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
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Toasts } from '../../core/toast';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError } from '../../core/api-client';
import { barangayShort } from '../../core/barangays';
import { CentreProfile, CentreProfilesApi } from '../../core/centre-profiles-api';
import { CentreReadinessApi, RView, approvalCounts, factsInForce } from '../../core/centre-readiness-api';
import { centreAttentionText, centreStopText, shutReasons } from '../../core/centre-readiness-copy';
import { admissionReference, rememberAdmission } from '../../core/command-admission-api';
import { dateTime } from '../../core/dates';
import { EvacIdentity, EvacuationApi, nameSearchQ } from '../../core/evacuation-api';
import { parseFamilyRecordLocator } from '../../core/family-record-locator';
import { validFamilyIdentity } from '../../core/family-record-validation';
import { NACentre, NARoom, NormalArrivalApi } from '../../core/normal-arrival-api';
import { NormalArrivalModel } from '../../core/normal-arrival-model';
import { plural } from '../../core/overview';
import { load, save } from '../../core/persist';
import { reliefReferenceFromTyped, reliefReferenceValid } from '../../core/relief-qr';
import { holdsAll, markWords, queryWords, textHas } from '../../core/text-match';
import { typedWork } from '../../core/typed-work';
import { ApiNeed, VulnerabilityApi, VulnerabilityBundle, vulnerabilityError } from '../../core/vulnerability-api';
import { ServerClock } from '../../core/server-clock';
import { DialogKeys } from '../dialog';
import { FamilyRecordCapture } from '../family-record-capture';
import { AddFamily, AddedFamily } from './add-family';
import { AdmissionReference } from './admission-reference';
import { SHOWN, familiesInside, givenName, nameList } from './centre-inside';
import {
  Desk,
  NeedKind,
  OPENS_WITH_APPROVAL,
  OPEN_FOR_PLACES,
  blockingReasons,
  canLeave,
  centreTrouble,
  checkInReason,
  deskOf,
  heldElsewhereText,
  matchParts,
  roomLacks,
  roomUnrecorded,
  supportGap,
} from './check-in-copy';
import { OfficeAssignmentHint } from './office-hint';
import { WhoDoes } from '../who-does';

const NEED_KINDS = ['medical', 'mobility', 'assisted'] as const satisfies readonly NeedKind[];
const NEED_LABELS: Record<NeedKind, string> = { medical: 'Medical support', mobility: 'Help with moving', assisted: 'Help to evacuate' };
interface NeedAnswer {
  status: ApiNeed;
  help: string;
}
type Needs = Record<NeedKind, NeedAnswer>;
const sameNeed = (a: NeedAnswer, b: NeedAnswer) => a.status === b.status && (a.status !== 'required' || a.help.trim() === b.help.trim());
/** How the line starts when someone else saved the same need first. */
const NEED_TAKEN = 'Someone else just changed what help ';
interface RoomChoice {
  id: string;
  name: string;
  free: number | null;
  why: string[];
  off: boolean;
  /**
   * FI-6: why a room can't take them, beside its name: what it lacks for whom ("no medical support for Juan"), "2 places
   * left, 3 needed", "full", or "can't take them"; for the room with the most free places, "most space".
   */
  note: string;
  /** Some places are left, but too few for everyone ticked (25 Dec 2026: it said "full"). */
  short: boolean;
  /**
   * Test matrix S6.10 (25 Dec 2026): what a room the server would otherwise take them in lacks for the people ticked ("not
   * accessible for Nestor", "access not recorded (Nestor needs it)"). Review (25 Dec 2026): the server refuses such a room
   * (ARRIVAL_SUPPORT, a fact not recorded counting as lacking), so the room is off. '' when it gives every help they need.
   */
  gap: string;
  /** Some of what it lacks is only not recorded in the center's readiness. */
  unrecorded: boolean;
  /** The help it gives that someone ticked needs ("accessible"), so the desk sees why it is on top. */
  gives: string;
}
/** FI-6: another center that can take the people ticked, when no room here can. */
interface OtherCentre {
  id: string;
  name: string;
  free: number | null;
  /** S6.10: its rooms that give the help they need ("Classroom A"); '' when nobody ticked needs help. */
  suits: string;
}
const GIVES: Record<NeedKind, string> = { medical: 'medical support', mobility: 'accessible', assisted: 'assisted-evacuation support' };
/** A center of this person's. `barangay` is the server's id, or its name (`named`) from the readiness list. */
interface CentreRow {
  id: string;
  name: string;
  barangay?: string;
  named?: boolean;
  status?: string;
}
/** 28 Dec 2026: a center to press, before one is chosen. */
interface DeskCard {
  id: string;
  name: string;
  where: string;
  status: string;
  /** Null while its readiness is read, or for someone who may not read it. */
  desk: Desk | null;
  say: string;
}
interface Done {
  family: string;
  who: string;
  room: string;
  at: string;
  inside: string;
  rest: string[];
  /** FI-24: the family's own page (its registration) and its needs record, one click from the done card. */
  registration: string;
  needsFamily: string;
  /** Live test E2.26: what the incident's admission step asks for, shown with a Copy button. */
  reference: string;
}
/** Pages one search reads at the server's largest page (200 families each): then it says it looked at part of the list. */
const SEARCH_PAGES = 40;
/** FI-6: other centers named when no room fits, and how many more pages of ten centers are read to find them. */
const OTHERS_SHOWN = 5;
const OTHER_PAGES = 10;
const SEARCH_WAIT = 300;
const READ_WAIT = 150;
/** Readiness records read for the cards, so many at a time; and the other centers shown before Show all. */
const DESKS_READ = 40;
const DESKS_AT_ONCE = 6;
const DESKS_SHOWN = 8;
/** Said when Record arrival is pressed before a room shows; it goes away once the rooms are read. */
const OTHER_CHECK = 'Others';
const ID_CHECKS = [
  'Barangay ID shown',
  'National ID shown',
  'Other government ID shown',
  'Resident ID shown in the app',
  'A barangay official knows them',
  OTHER_CHECK,
];
const ROOMS_READING = 'The rooms are still being read. Try again in a moment.';
/** For staff who can't record needs themselves; taken back once the page reads that a colleague did. */
const NEEDS_FIRST =
  'Their needs have to be recorded first. Ask someone who may register evacuees, or the Super Admin. Then press Check again.';
const CHANGED = 'This family or the center changed just now. Check who is here, then press Record arrival again.';
/** Another desk was first, or an earlier press was saved after all: there is no one left in this family to check in. */
const ALL_IN = 'They are checked in already, so nothing was recorded twice. You can go on with the next family.';
/** An error this page worded itself, shown as it is. */
const said = (e: unknown) => (e instanceof Error && e.constructor === Error ? e.message : describeError(e));

/**
 * Check in a family on one page (Kim, 16 Dec 2026): the center, the family search, who is here, the room, and one button.
 * It replaces the family lookup with its review and the four arrival steps. The server's own sequence is unchanged and
 * still runs in full behind the button: a saved draft, the in-person confirmation with how it was checked, the arrival.
 */
@Component({
  selector: 'app-check-in',
  imports: [
    WhoDoes,
    AddFamily,
    AdmissionReference,
    DialogKeys,
    FamilyRecordCapture,
    FormsModule,
    NgTemplateOutlet,
    OfficeAssignmentHint,
    RouterLink,
  ],
  templateUrl: './check-in.html',
  styleUrl: './check-in.css',
})
export class CheckInPage {
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private readonly config = inject(API_CONFIG);
  private readonly arrivals = inject(NormalArrivalApi);
  private readonly evacuation = inject(EvacuationApi);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap);
  private readonly query = toSignal(this.route.queryParamMap);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');
  readonly model = new NormalArrivalModel(
    this.arrivals,
    {
      getItem: (k) => sessionStorage.getItem(k),
      setItem: (k, v) => sessionStorage.setItem(k, v),
      removeItem: (k) => sessionStorage.removeItem(k),
    },
    this.config.baseUrl ?? 'none',
    () => this.serverClock.now(),
  );
  readonly plural = plural;
  /** A name with what was typed marked: the whole piece, else each word of it ("Rosa Reyes" for Rosa Santos Reyes). */
  parts(text: string, query: string): { text: string; hit: boolean }[] {
    const whole = matchParts(text, query);
    if (whole.some((p) => p.hit) || queryWords(query).length < 2) return whole;
    return markWords(text, query).map((p) => ({ text: p.t, hit: p.m }));
  }
  readonly kinds = NEED_KINDS;
  readonly needLabels = NEED_LABELS;
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;

  // ---- Who may do what ----
  private may(action: string) {
    return can(this.access.current(), 'sakuna', 'Evacuee monitoring', action);
  }
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'evacuee-monitoring') &&
      this.may('View') &&
      this.may('View evacuee needs'),
  );
  readonly canManage = computed(() => this.canView() && this.may('Manage evacuation'));
  readonly canSearch = computed(() => this.canView() && this.may('Register evacuees'));
  readonly canAddFamily = computed(() => this.canSearch() && this.canManage());
  /**
   * S2 (decided 26 Dec 2026): whoever checks families in also records the help they need, and adds a family that isn't on
   * record (`canAddFamily`). Until then both took rights on Residents, which no role at the desk has.
   */
  readonly canRecordNeeds = computed(() => (this.canSearch() && this.canManage()) || this.canOpenNeeds());
  /** The family's own page in Residents, under that page's own access. */
  readonly canOpenNeeds = computed(() => {
    const p = this.access.current();
    return canOpenSub(p, 'residents', 'household-vulnerability') && can(p, 'residents', 'Household vulnerability', 'Edit');
  });
  readonly canOpenCentre = computed(() => canOpenSub(this.access.current(), 'sakuna', 'centre-profiles'));
  private readonly canOpenReadiness = computed(() => canOpenSub(this.access.current(), 'sakuna', 'centre-readiness'));

  // ---- The center ----
  readonly centreId = signal('');
  readonly centres = signal<CentreRow[]>([]);
  readonly centresRead = signal(false);
  /** 30 Dec 2026: not every center could be read. "Change center" stays and reads them again; it used to go without a word. */
  readonly centresLost = signal(false);
  readonly centresReading = signal(false);
  readonly centresNote = signal('');
  readonly canChange = computed(() => this.centres().length > 1 || this.centresLost());
  readonly choosing = signal(false);
  private readonly profile = signal<{
    id: string;
    name: string;
    status: CentreProfile['reported_status'];
    barangay?: string;
  } | null>(null);
  /** The barangays' names by the server's id, read once for Add family. */
  private readonly barangayNames = signal<ReadonlyMap<string, string>>(new Map());
  /** FI-25: Add family starts on the center's barangay, where most families at its desk come from. */
  readonly centreBarangay = computed(() => {
    const id = this.profile()?.barangay || this.centres().find((c) => c.id === this.centreId())?.barangay || '';
    return (id && this.barangayNames().get(id)) || '';
  });
  private readonly readiness = signal<RView | null>(null);
  /** 30 Dec 2026: it could not be read. Without a word the desk learned that a center is closed only from a refused check-in. */
  readonly readinessLost = signal(false);
  /** Someone pressed Try again, and the answer is still on its way. */
  readonly readinessAgain = signal(false);
  /** What the last check-in left inside: newer than the readiness record read when the page opened. */
  private readonly after = signal<{ people: number; reserved: number } | null>(null);
  private readonly continued = signal('');
  private readonly limit = signal<number | null>(null);
  readonly centreOption = computed(() => this.model.context()?.centres.find((c) => c.id === this.centreId()) ?? null);
  readonly centreName = computed(
    () =>
      this.profile()?.name ||
      this.readiness()?.centre.name ||
      this.centres().find((c) => c.id === this.centreId())?.name ||
      this.centreOption()?.name ||
      '',
  );
  /** Free places: the person limit less the people inside and the places held, as the latest read has them. */
  readonly free = computed(() => {
    const limit = this.limit(),
      now = this.after(),
      c = this.readiness()?.basis?.counts ?? this.readiness()?.counter?.counts;
    // A center that takes no one in has no free places, whatever limit was sent for it (28 Dec 2026).
    if (limit === null || this.notReady()) return null;
    if (now) return Math.max(0, limit - now.people - now.reserved);
    if (c) return Math.max(0, limit - c.present - c.reserved);
    const o = this.centreOption()?.counts.available;
    return o === null || o === undefined ? null : Math.max(0, o);
  });
  /** Full or Closed: staff are told first, and may go on. */
  readonly warning = computed(() => {
    const p = this.profile();
    return p && (p.status === 'Full' || p.status === 'Closed') && this.continued() !== p.id ? p.status : null;
  });
  /** The center can't take anyone yet, said before a family is looked up rather than after. */
  readonly notReady = computed(() => {
    const v = this.readiness();
    if (!v || v.applicability.available) return '';
    if (!approvalCounts(v)) return OPENS_WITH_APPROVAL;
    // EC-4 (25 Dec 2026): one person's need read "Its readiness approval has lapsed", and so did a center whose private
    // details this person isn't shown.
    if (this.stopped()) return this.stopped();
    const why = shutReasons(v);
    if (!why.length) return '';
    // Edge check R13 (25 Dec 2026): an approval that simply ran out says so, as the Centers board does.
    return checkInReason(why.includes('SOURCE_ENDED') ? 'ARRIVAL_SOURCE_ENDED' : 'ARRIVAL_SOURCE_CHANGED');
  });
  /** EC-4: what stops check-in while the approval still holds: someone inside needs help, not a new approval. */
  readonly stopped = computed(() => centreStopText(this.readiness()));
  /** S6 (26 Dec 2026): someone inside who needs another room, or whose needs aren't recorded. Check-in goes on. */
  readonly attention = computed(() => centreAttentionText(this.readiness()));
  /** FI-1 (24 Dec 2026): who approves this center's readiness, by name, read from its team when it can't take anyone. */
  readonly approvers = signal<string[]>([]);
  readonly approverWords = computed(() => {
    const a = this.approvers();
    if (!a.length || this.stopped()) return '';
    return a.length === 1
      ? 'Its approver is ' + a[0] + '.'
      : 'Its approvers are ' + a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] + '.';
  });
  /** FI-1: the center's readiness page, where it is sent for approval again; only for someone who may open it. */
  readonly readinessLink = computed(() =>
    this.notReady() && !this.stopped() && this.canOpenReadiness() && this.centreId() ? ['/sakuna/centre-readiness', this.centreId()] : null,
  );

  // ---- The centers as cards, before one is chosen (28 Dec 2026) ----
  private readonly desks = signal<ReadonlyMap<string, Desk>>(new Map());
  private readonly desksBusy = signal(false);
  /** The centers asked for their places and not answered yet. With more than `DESKS_READ` of them the last ones aren't asked. */
  private readonly deskReads = signal<ReadonlyMap<string, 'reading' | 'failed'>>(new Map());
  readonly allDesks = signal(false);
  /** The open centers, then the others. They stand by name, so no card moves under a finger while the places are read. */
  readonly deskCards = computed(() => {
    const names = this.barangayNames(),
      cards = this.centres().map((c): DeskCard => {
        const at = c.barangay ? (names.get(c.barangay) ?? (c.named ? c.barangay : '')) : '',
          desk = this.desks().get(c.id) ?? null,
          read = this.deskReads().get(c.id);
        return {
          id: c.id,
          name: c.name,
          where: at ? barangayShort(at) : '',
          status: c.status ?? '',
          desk,
          say:
            desk?.text ??
            (read === 'reading'
              ? 'Reading its places…'
              : read === 'failed'
                ? 'Its places couldn’t be read.'
                : this.canOpenReadiness()
                  ? OPEN_FOR_PLACES
                  : ''),
        };
      }),
      open = cards.filter((c) => !c.status || c.status === 'Open');
    if (!open.length) return { open: cards, rest: [], more: 0 };
    const rest = cards.filter((c) => !open.includes(c)),
      shown = this.allDesks() ? rest : rest.slice(0, DESKS_SHOWN);
    return { open, rest: shown, more: rest.length - shown.length };
  });
  /** Every center's readiness, the open ones first. What was read before stays when one can't be read again. */
  private async readDesks() {
    if (!this.canOpenReadiness() || this.desksBusy()) return;
    const epoch = this.epoch,
      api = this.injector.get(CentreReadinessApi),
      isOpen = (c: { status?: string }) => !c.status || c.status === 'Open',
      want = [...this.centres()].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a))).slice(0, DESKS_READ);
    this.desksBusy.set(true);
    this.deskReads.set(new Map(want.map((c) => [c.id, 'reading' as const])));
    const answered = (cid: string, failed = false) =>
      this.deskReads.update((m) => {
        const next = new Map(m);
        if (failed) next.set(cid, 'failed');
        else next.delete(cid);
        return next;
      });
    for (let i = 0; i < want.length && epoch === this.epoch; i += DESKS_AT_ONCE)
      await Promise.all(
        want.slice(i, i + DESKS_AT_ONCE).map((c) =>
          api.get(c.id).then(
            (v) => {
              if (epoch !== this.epoch) return;
              this.desks.update((m) => new Map(m).set(c.id, deskOf(v)));
              answered(c.id);
            },
            () => {
              if (epoch === this.epoch) answered(c.id, true);
            },
          ),
        ),
      );
    if (epoch === this.epoch) this.desksBusy.set(false);
  }

  // ---- Who is here already (Kim, 16 Dec 2026) ----
  readonly shown = SHOWN;
  readonly hereAll = signal(false);
  /**
   * The families inside, those with someone still to check in first. Null while a search is on screen, and for someone
   * who may not see the people inside.
   */
  readonly hereNow = computed(() => {
    const v = this.readiness();
    if (!v?.basis || this.text().trim().length > 1) return null;
    return familiesInside(v).sort((a, b) => Number(b.missing.length > 0) - Number(a.missing.length > 0));
  });
  readonly herePeople = computed(() => this.readiness()?.basis?.present.length ?? 0);

  // ---- Finding the family ----
  readonly offices = signal<{ id: string; name: string }[]>([]);
  readonly office = signal('');
  readonly officesRead = signal(false);
  /**
   * CI-7 (25 Dec 2026): why the offices couldn't be read. Without one no family can be searched, and the message went with
   * the first letter typed: the box stayed empty for good. Now it stays, and a search or Try again reads them again.
   */
  readonly officesError = signal('');
  readonly officesBusy = signal(false);
  private officesReader: Promise<void> | null = null;
  readonly text = signal('');
  readonly results = signal<EvacIdentity[]>([]);
  /** The text the results answer; '' until a search finished. */
  readonly searched = signal('');
  readonly searching = signal(false);
  readonly partly = signal(false);
  readonly leftOut = signal(0);
  /** Several words typed: the server was asked for one of them, so its count is of everyone with that part of the name. */
  readonly byPart = computed(() => queryWords(this.searched()).length > 1);
  readonly searchError = signal('');
  readonly opening = signal('');
  readonly adding = signal(false);
  /** S2.22: "The Villareal family is saved, 4 people (MM-RES-2026-0031). Check them in below." after Add family. */
  readonly addedNote = signal('');
  /** Changes when the tab is hidden or a family opens, which stops the camera. */
  readonly camera = signal(0);

  // ---- The family and the form ----
  readonly aggregateId = signal('');
  readonly starting = signal(false);
  readonly picked = signal<string[]>([]);
  readonly reading = signal(false);
  readonly roomChoice = signal('');
  /** The choice in "How you checked who they are" (Kim, 16 Dec 2026); Others opens a text field. */
  readonly checks = ID_CHECKS;
  readonly others = OTHER_CHECK;
  readonly check = signal('');
  readonly checkText = signal('');
  /** What is saved with the arrival: the choice, or what was typed for Others. */
  readonly source = computed(() => (this.check() === OTHER_CHECK ? this.checkText().trim() : this.check()));
  readonly inPerson = signal(false);
  readonly noneNeeds = signal(false);
  /** What was said here about each person's needs: only the ones changed at this desk. */
  readonly answers = signal<Record<string, Partial<Needs>>>({});
  readonly needsRecord = signal<VulnerabilityBundle | null>(null);
  readonly needsFor = signal('');
  readonly needsForm = signal<Needs | null>(null);
  readonly needsProblem = signal('');
  /** The need whose "What help?" is still empty, for that message. */
  readonly needsGap = signal<NeedKind | ''>('');
  readonly recording = signal(false);
  readonly problem = signal('');
  readonly done = signal<Done | null>(null);
  private readonly addBox = viewChild(AddFamily);
  /** What was ticked, chosen or typed for this family and isn't recorded yet: leaving the page asks first. */
  readonly typed = typedWork({
    read: () => ({
      people: this.picked(),
      room: this.roomChoice(),
      check: this.source(),
      here: this.inPerson(),
      needs: [this.noneNeeds(), this.answers(), this.needsTyped()],
      adding: !!this.addBox()?.hasTyped(),
    }),
    ask: 'This check-in isn’t recorded yet. Leave this family and discard what you entered?',
  });
  readonly pending = computed(() => this.model.pending());
  /**
   * Test matrix B3.3: a save is marked before it is sent, so "didn't finish clearly" shows only once nothing is being
   * sent or read any more; while it is on its way the button says Recording….
   */
  readonly stuck = computed(() => (this.recording() || this.model.busy() ? null : this.pending()));
  readonly pendingElsewhere = computed(() => !!this.pending() && this.pending()!.aggregate_id !== this.aggregateId());
  readonly familyName = computed(() => this.model.context()?.family_name ?? '');
  readonly familyTitle = computed(() => (/\bfamily$/i.test(this.familyName()) ? this.familyName() : this.familyName() + ' family'));
  readonly members = computed(() => this.model.context()?.members ?? []);
  readonly canArrive = computed(() => this.members().some((m) => m.eligible));
  private readonly allIn = computed(() => this.members().length > 0 && !this.canArrive());
  readonly optionCentres = computed(() => this.model.context()?.centres ?? []);
  /**
   * FA-2 (25 Dec 2026): a relative is at a center that is not in order, so every center refuses the rest of the family for
   * that center's reason. It read as this center's own, and a mother and her baby could be sent away for nothing. This
   * center passed its own check when it has no reasons itself, so such a reason on its rooms is always another center's.
   */
  readonly heldElsewhere = computed(() => {
    const here = this.centreOption(),
      code = here?.rooms.flatMap((r) => r.reasons).find(centreTrouble);
    if (!here || !code || blockingReasons(here.reasons).length) return null;
    const away = this.members().filter((m) => m.centre_id && m.centre_id !== here.id),
      moves = (this.model.current()?.aggregate.state.transfers ?? [])
        .filter((t) => t.state === 'reserved' || t.state === 'in_transit')
        .flatMap((t) => [t.source.centre_id, t.destination.centre_id])
        .filter((id) => id !== here.id),
      linked = [...away.map((m) => m.centre_id ?? ''), ...moves],
      listed = (id: string) => this.optionCentres().find((c) => c.id === id),
      reasons = (id: string) => blockingReasons(listed(id)?.reasons ?? []),
      // The one that is not in order; else one that the pages read so far don't list.
      id = linked.find((x) => reasons(x).length > 0) ?? linked.find((x) => !listed(x)) ?? '',
      centre = listed(id)?.name ?? this.centres().find((c) => c.id === id)?.name ?? '',
      people = away.filter((m) => m.centre_id === id).map((m) => this.given(m.id)),
      why = reasons(id)[0] ?? code;
    return {
      text: heldElsewhereText(people, centre, why),
      /** Who may be checked out there first, when that is still recorded. */
      leave: centre && canLeave(why) ? nameList(people) : '',
      readiness: this.canOpenReadiness() ? id : '',
      centre,
    };
  });
  /** The rooms as they were when Record arrival was pressed: each server step puts the read away. */
  private readonly held = signal<RoomChoice[]>([]);
  /** FI-6: the people ticked, by first name, with the needs recorded or just said for them here. */
  private readonly tickedNeeds = computed(() =>
    this.picked().map((id) => ({
      name: this.given(id),
      needs: NEED_KINDS.filter((k) => (this.answers()[id]?.[k] ?? this.known(id, k))?.status === 'required'),
    })),
  );
  /** The help the people ticked need, each once. */
  private readonly neededHelp = computed(() => NEED_KINDS.filter((k) => this.tickedNeeds().some((p) => p.needs.includes(k))));
  readonly rooms = computed<RoomChoice[]>(() => {
    if (this.recording()) return this.held();
    const centre = this.centreOption();
    if (!centre) return [];
    const people = this.tickedNeeds(),
      needed = this.neededHelp();
    const list = centre.rooms.map((r) => {
      const why = this.roomReasons(centre, r),
        free = this.roomFree(centre, r),
        // Places are left, but too few for everyone ticked.
        left = why.includes('ARRIVAL_CAPACITY') && free !== null && free < people.length ? free : 0,
        support = why.includes('ARRIVAL_SUPPORT'),
        lacks = roomLacks(r.support_summary),
        unknown = roomUnrecorded(r.support_summary),
        gap = supportGap(lacks, people, unknown),
        gives = needed
          .filter((k) => !lacks.includes(k))
          .map((k) => GIVES[k])
          .join(', '),
        // EC-6 (25 Dec 2026): a room with places left isn't full: it is the center's own limit they would pass.
        centreFull = (r.counts.available ?? 0) >= Math.max(1, people.length),
        note = !why.length
          ? gap
          : (support ? gap : '') ||
            (support
              ? 'can’t give the help they need'
              : left
                ? plural(left, 'place', 'places') + (centreFull ? ' left in the center, ' : ' left, ') + people.length + ' needed'
                : why.includes('ARRIVAL_CAPACITY')
                  ? centreFull
                    ? 'not enough places left in the center'
                    : 'full'
                  : 'can’t take them');
      // Review (25 Dec 2026): the server refuses a room that lacks help someone needs (ARRIVAL_SUPPORT; a fact not recorded
      // counts as lacking), so such a room can't be picked; it says what it lacks, and for whom.
      return {
        id: r.id,
        name: r.name,
        free,
        why,
        off: why.length > 0 || !!gap,
        note,
        short: left > 0,
        gap: why.length ? '' : gap,
        unrecorded: !!gap && note === gap && needed.some((k) => unknown.includes(k)),
        gives,
      };
    });
    // FI-6: the rooms that can take them come first, the most free places on top, so that one is picked unless staff choose.
    // S6.10: each gives every help someone ticked needs; the rooms that lack only that come next, then the ones turned away.
    const open = list.filter((r) => !r.off).sort((a, b) => (b.free ?? -1) - (a.free ?? -1));
    if (open.length > 1 && open[0].free !== null && open[0].free > (open[1].free ?? -1) && !open[0].gives)
      open[0] = { ...open[0], note: 'most space' };
    return [...open, ...list.filter((r) => r.off).sort((a, b) => Number(!a.gap) - Number(!b.gap))];
  });
  /**
   * S6.10, review (25 Dec 2026): the room the desk chose can't take them any more (it lacks help someone ticked needs, or
   * places for everyone ticked), so another room is used: say which, and why.
   */
  readonly roomWarning = computed(() => {
    const chosen = this.rooms().find((x) => x.id === this.roomChoice()),
      r = this.room(),
      why = chosen ? chosen.gap || (chosen.why.includes('ARRIVAL_CAPACITY') ? chosen.note : '') : '';
    if (!chosen || !why || !r || r.id === chosen.id) return '';
    return chosen.name + ' can’t take them: ' + why + '. ' + r.name + ' is used instead' + (r.gives ? ' (' + r.gives + ')' : '') + '.';
  });
  /** The room used: the one chosen while it can take them, else the one with the most free places. */
  readonly room = computed(() => {
    const open = this.rooms().filter((r) => !r.off);
    return open.find((r) => r.id === this.roomChoice()) ?? open[0] ?? null;
  });
  /** "Main room · 9 free · most space", "Annex · no medical support for Juan". */
  roomLabel(r: RoomChoice) {
    return r.off
      ? r.name + ' · ' + r.note
      : r.name + (r.free === null ? '' : ' · ' + r.free + ' free') + (r.gives ? ' · ' + r.gives : '') + (r.note ? ' · ' + r.note : '');
  }
  /** Why no room of this center can take them, once the rooms are read. */
  readonly noRoom = computed(() => {
    if (
      !this.model.context()?.options_complete ||
      !this.centreId() ||
      !this.picked().length ||
      this.recording() ||
      this.reading() ||
      this.room()
    )
      return '';
    const o = this.centreOption();
    if (!o) return 'Your access doesn’t cover this center. Choose another center.';
    const held = this.heldElsewhere();
    if (held) return held.text;
    const rooms = this.rooms();
    // FI-6: a room that lacks a need says which, and for whom; one that only lacks the record of it says how to fix that. One
    // with too few places for everyone ticked says how many are left.
    if (!blockingReasons(o.reasons).length && rooms.some((r) => r.why.includes('ARRIVAL_SUPPORT') || !!r.gap || r.short)) {
      const notes = [...new Set(rooms.map((r) => r.note))];
      return (
        'No room here can take them: ' +
        (notes.length === 1 ? notes[0] : rooms.map((r) => r.name + ', ' + r.note).join('; ')) +
        '.' +
        (rooms.some((r) => r.unrecorded)
          ? ' If a room does give that help, it has to be recorded in the center’s readiness and approved by the MDRRMO.'
          : '')
      );
    }
    const why = [...blockingReasons(o.reasons), ...rooms.flatMap((r) => r.why)];
    return checkInReason(why[0] ?? 'READINESS_CONFIGURATION_REQUIRED');
  });
  /** The rooms couldn't be read for the people ticked (a weak signal, or a refusal), which isn't "No room can take them". */
  readonly roomsUnread = computed(
    () => this.picked().length > 0 && !!this.centreId() && !this.reading() && !this.recording() && !this.room() && !this.noRoom(),
  );
  /**
   * FI-6: when no room here can take them, the other centers whose rooms can (approved, with room, and giving the help
   * they need), most free places first. Each is a center this person may check families in at. S6.10: when someone
   * ticked needs help, only the centers with a room that gives it, naming those rooms.
   */
  readonly otherCentres = computed<OtherCentre[]>(() => {
    if (!this.noRoom()) return [];
    const people = this.tickedNeeds(),
      helped = this.neededHelp().length > 0,
      // FA-4: by the page's own reasons too, as the server allows no room while someone's needs aren't recorded.
      open = (c: NACentre) => c.rooms.filter((r) => !this.roomReasons(c, r).length);
    return this.optionCentres()
      .filter((c) => c.id !== this.centreId() && open(c).length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        free: c.counts.available === null ? null : Math.max(0, c.counts.available),
        suits: helped
          ? open(c)
              .filter((r) => !supportGap(roomLacks(r.support_summary), people))
              .map((r) => r.name)
              .join(', ')
          : '',
      }))
      .filter((c) => !helped || !!c.suits)
      .sort((a, b) => (b.free ?? -1) - (a.free ?? -1))
      .slice(0, OTHERS_SHOWN);
  });
  /** "Classroom A · 7 places free" when that room is why it is listed; else "12 places free" or "Has room for them". */
  centreLine(c: OtherCentre) {
    const free = c.free === null ? '' : plural(c.free, 'place', 'places') + ' free';
    return c.suits ? c.suits + (free ? ' · ' + free : '') : free || 'Has room for them';
  }
  /** People ticked whose needs are not in the records yet. */
  readonly unknownPeople = computed(() => this.picked().filter((id) => NEED_KINDS.some((k) => this.known(id, k)?.status === 'unknown')));
  /** Of those, the ones nothing was said about on this page either. */
  readonly toAsk = computed(() => this.unknownPeople().filter((id) => !this.answers()[id]));
  readonly someNeed = computed(() => this.picked().some((id) => this.needLines(id).length > 0));

  private epoch = 0;
  private searchEpoch = 0;
  private readEpoch = 0;
  private centreEpoch = 0;
  private readinessEpoch = 0;
  private reader: Promise<void> = Promise.resolve();
  private readTimer: ReturnType<typeof setTimeout> | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** One save reference per family, so pressing Check in again after a lost reply never registers them twice. */
  private readonly registrations = new Map<string, string>();

  constructor() {
    effect(() => {
      // A different person, their access, or another address: start over.
      const key = [this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.params(), this.query()],
        allowed = this.canView();
      untracked(() => {
        void key;
        void this.begin(allowed);
      });
    });
    // Read again each time the cards show: places go fast on such a night.
    effect(() => {
      if (this.stage() === 'center' && this.centres().length) untracked(() => void this.readDesks());
    });
    const hidden = () => document.hidden && this.camera.update((n) => n + 1);
    document.addEventListener('visibilitychange', hidden);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', hidden);
      clearTimeout(this.readTimer);
      clearTimeout(this.searchTimer);
      this.epoch++;
      this.searchEpoch++;
      this.readEpoch++;
      this.centreEpoch++;
      this.model.destroy();
    });
  }
  private async begin(allowed: boolean) {
    this.epoch++;
    this.clearSearch();
    this.clearFamily();
    this.offices.set([]);
    this.officesRead.set(false);
    this.officesError.set('');
    this.officesBusy.set(false);
    this.officesReader = null;
    this.office.set('');
    this.centres.set([]);
    this.desks.set(new Map());
    this.desksBusy.set(false);
    this.deskReads.set(new Map());
    this.allDesks.set(false);
    this.centresRead.set(false);
    this.centresLost.set(false);
    this.centresReading.set(false);
    this.centresNote.set('');
    this.choosing.set(false);
    this.opening.set('');
    this.linkNote.set('');
    this.useCentre('');
    if (!this.enabled || !allowed) return;
    // N16: a center is remembered only once it is known to be one of this person's: a bad link used to replace the one
    // they last used.
    this.useCentre(this.query()?.get('center') || load<string>(this.centreKey(), ''), false);
    const family = this.params()?.get('id');
    if (family) void this.openRegistration(family);
    if (this.canSearch()) void this.readOffices();
    if (this.canAddFamily() || this.canOpenCentre()) void this.readBarangays();
    await this.readCentres();
  }
  /** FI-25: the barangays' names, so Add family can start on the center's. Without them it starts empty, as before. */
  private async readBarangays() {
    const epoch = this.epoch;
    try {
      const list = await this.injector.get(CentreProfilesApi).barangays();
      if (epoch === this.epoch) this.barangayNames.set(new Map(list.items.map((b) => [b.id, b.name])));
    } catch {
      // Add family still offers every barangay in the person's scope.
    }
  }

  // ---- Center ----
  private centreKey() {
    return 'checkin-center.' + this.access.current().id;
  }
  async readCentres() {
    if (this.centresReading()) return;
    const epoch = this.epoch,
      found: CentreRow[] = [];
    let lost = false;
    this.centresReading.set(true);
    try {
      for (let cursor: string | undefined, n = 0; n < 25; n++) {
        let next: string | null = null;
        if (this.canOpenCentre()) {
          const p = await this.injector.get(CentreProfilesApi).list(cursor);
          found.push(
            ...p.items.map(({ id, state: { profile: c } }) => ({ id, name: c.name, barangay: c.barangay_id, status: c.reported_status })),
          );
          next = p.next_cursor;
        } else if (this.canOpenReadiness()) {
          const p = await this.injector.get(CentreReadinessApi).centres('', cursor);
          found.push(...p.items.map((c) => ({ id: c.id, name: c.name, barangay: c.barangay, named: true })));
          next = p.next_cursor;
        }
        if (!next || next === cursor) break;
        cursor = next;
      }
    } catch (e) {
      // The room read names the centers too, so a family can still be checked in without this list.
      lost = !(e instanceof ApiError && [401, 403, 404].includes(e.status));
    }
    if (epoch !== this.epoch) return;
    this.centresReading.set(false);
    this.centresLost.set(lost);
    // A read that broke off never takes away the centers that were already there.
    if (lost) found.push(...this.centres().filter((c) => !found.some((f) => f.id === c.id)));
    this.centres.set(found.sort((a, b) => a.name.localeCompare(b.name)));
    this.centresRead.set(true);
    // The remembered center may be gone; with one center there is nothing to choose.
    if (found.some((c) => c.id === this.centreId())) save(this.centreKey(), this.centreId());
    // Only a list that was read to its end can say that a center isn't on it, or that there is just one.
    else if (this.centreId() && found.length && !lost && !this.recording()) {
      this.linkNote.set(
        this.centreId() === this.query()?.get('center') ? 'The center in that link isn’t one of yours. Choose where you are.' : '',
      );
      this.useCentre('');
    }
    if (!this.centreId() && found.length === 1 && !lost) this.useCentre(found[0].id);
  }
  /** Change center: with a list that could not be read, it is read again first (30 Dec 2026). */
  async changeCentre() {
    if (this.centresReading()) return;
    this.centresNote.set('');
    if (this.centresLost()) {
      const epoch = this.epoch,
        family = this.aggregateId(),
        done = this.done();
      await this.readCentres();
      // The answer came late and the person went on with a family: that stays in front. The button opens the list now.
      if (epoch !== this.epoch || this.recording() || this.done() !== done || this.aggregateId() !== family) return;
      if (this.centres().length < 2) {
        if (this.centresLost())
          this.centresNote.set('The list of centers couldn’t be read just now. Press Change center again in a moment.');
        else if (this.centreId() && this.centres().length) this.centresNote.set('There is no other center you can check families in at.');
        return;
      }
    }
    this.choosing.set(true);
  }
  chooseCentre(id: string) {
    if (!id || this.recording()) return;
    this.useCentre(id);
    this.choosing.set(false);
    this.roomChoice.set('');
    this.inPerson.set(false);
    this.problem.set('');
    if (this.aggregateId()) this.readRooms(0);
    else this.focusSearch();
  }
  continueAnyway() {
    this.continued.set(this.centreId());
    this.focusSearch();
  }
  /** N16: why the page is back at the choice of center when its link named one. */
  readonly linkNote = signal('');
  private useCentre(id: string, remember = true) {
    const epoch = ++this.centreEpoch;
    this.centreId.set(id);
    this.profile.set(null);
    this.readiness.set(null);
    this.readinessLost.set(false);
    this.after.set(null);
    this.limit.set(null);
    this.hereAll.set(false);
    if (!id) return;
    this.linkNote.set('');
    if (remember) save(this.centreKey(), id);
    if (this.canOpenCentre())
      void this.injector
        .get(CentreProfilesApi)
        .get(id)
        .then((c) => {
          if (epoch === this.centreEpoch)
            this.profile.set({
              id: c.id,
              name: c.state.profile.name,
              status: c.state.profile.reported_status,
              barangay: c.state.profile.barangay_id,
            });
        })
        .catch(() => undefined);
    this.readReadiness();
  }
  /** FI-1: the approvers' names, only while the center can't take anyone; a team this person may not read names no one. */
  private readApprovers(v: RView, epoch: number, read: number) {
    if (v.applicability.available) {
      this.approvers.set([]);
      return;
    }
    const none = () => {
      if (epoch === this.centreEpoch && read === this.readinessEpoch) this.approvers.set([]);
    };
    try {
      void this.injector
        .get(CentreReadinessApi)
        .team(v.centre.id)
        .then((t) => {
          if (epoch === this.centreEpoch && read === this.readinessEpoch)
            this.approvers.set((t.approvers ?? []).map((a) => a.name).filter(Boolean));
        })
        .catch(none);
    } catch {
      none();
    }
  }
  /** The center's approval, count and people inside: when it is chosen, after a check-in, and back at the search. */
  readReadiness(again = false) {
    const epoch = this.centreEpoch,
      id = this.centreId(),
      read = ++this.readinessEpoch;
    this.readinessAgain.set(false);
    if (!id || !this.canOpenReadiness()) return;
    this.readinessAgain.set(again);
    void this.injector
      .get(CentreReadinessApi)
      .get(id)
      .then((v) => {
        if (epoch !== this.centreEpoch || read !== this.readinessEpoch) return;
        this.readinessAgain.set(false);
        this.readiness.set(v);
        this.readinessLost.set(false);
        this.after.set(null);
        this.limit.update((n) => factsInForce(v)?.centre_limit ?? n);
        this.readApprovers(v, epoch, read);
      })
      .catch((e) => {
        if (epoch !== this.centreEpoch || read !== this.readinessEpoch) return;
        // An old list would name people who may have left.
        this.readinessAgain.set(false);
        this.readiness.set(null);
        this.readinessLost.set(!(e instanceof ApiError && [401, 403, 404].includes(e.status)));
      });
  }
  readonly stage = computed<'center' | 'warn' | 'search' | 'family' | 'done'>(() => {
    if (this.choosing()) return 'center';
    if (this.done()) return 'done';
    if (!this.centreId() && this.centres().length > 0) return 'center';
    if (this.warning()) return 'warn';
    return this.aggregateId() ? 'family' : 'search';
  });

  // ---- Search ----
  /** One reading at a time: a search and Try again wait for the one under way. */
  readOffices(): Promise<void> {
    if (this.officesReader) return this.officesReader;
    this.officesBusy.set(true);
    const run: Promise<void> = this.officesNow().finally(() => {
      if (this.officesReader !== run) return;
      this.officesReader = null;
      this.officesBusy.set(false);
    });
    this.officesReader = run;
    return run;
  }
  private async officesNow() {
    const epoch = this.epoch,
      again = !!this.officesError(),
      found: { id: string; name: string }[] = [];
    try {
      for (let cursor: string | undefined, n = 0; n < 10; n++) {
        const p = await this.evacuation.offices(cursor);
        found.push(...p.items);
        if (!p.next_cursor || p.next_cursor === cursor) break;
        cursor = p.next_cursor;
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.officesError.set(describeError(e));
      if (!again && !this.text()) this.focusSearch();
      return;
    }
    if (epoch !== this.epoch) return;
    this.officesError.set('');
    this.offices.set(found);
    // The office that registers a family: the person's own, else the MDRRMO, else they choose once.
    const pick = found.length === 1 ? found[0] : found.find((o) => /disaster risk reduction|\bMDRRMO\b/i.test(o.name));
    this.office.set(pick?.id ?? '');
    this.officesRead.set(true);
    if (this.text().trim()) this.searchSoon();
    else if (!again) this.focusSearch();
  }
  /** Moves focus to the part a press just opened, so a screen reader reads it; the page scrolls only if it is out of view. */
  private focusOn(selector: string) {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
  private focusSearch() {
    setTimeout(() => this.searchBox()?.nativeElement.focus({ preventScroll: true }));
  }
  type(value: string) {
    this.text.set(value.slice(0, 256));
    this.searchSoon();
  }
  private searchSoon() {
    this.searchEpoch++;
    clearTimeout(this.searchTimer);
    this.searchError.set('');
    this.searching.set(false);
    if (this.text().trim().length >= 2) {
      this.searchTimer = setTimeout(() => void this.search(), SEARCH_WAIT);
      return;
    }
    this.results.set([]);
    this.searched.set('');
    this.leftOut.set(0);
  }
  async search() {
    clearTimeout(this.searchTimer);
    const q = this.text().trim(),
      office = this.office();
    // The search itself follows once the offices are read.
    if (q.length >= 2 && this.canSearch() && this.officesError()) return this.readOffices();
    if (q.length < 2 || !office || !this.canSearch()) return;
    const epoch = ++this.searchEpoch,
      mine = () => epoch === this.searchEpoch;
    this.searching.set(true);
    this.searchError.set('');
    const found: EvacIdentity[] = [];
    let left = 0,
      more = false;
    try {
      const code = parseFamilyRecordLocator(q, 'manual');
      if (code.ok) {
        const f = await this.evacuation.identity(code.family_id, office);
        if (!mine()) return;
        if (!validFamilyIdentity(f, code.family_id)) throw Error('This family’s details couldn’t be checked. Try again.');
        found.push(f);
      } else if (nameSearchQ(q)) {
        // CI-3 (25 Dec 2026): the server looks for the text as one piece, so "Rosa Reyes" missed Rosa Santos Reyes and the
        // desk was told to add her again. It is asked for the longest word, and the family needs every word in one name.
        const seen = new Set<string>(),
          words = queryWords(q),
          longest = words.reduce((a, b) => (b.length > a.length ? b : a), ''),
          ask = words.length > 1 && longest.length > 1 ? longest : q,
          named = (f: EvacIdentity) =>
            ask === q || [f.display.family_name, ...f.display.members.map((m) => m.name)].some((n) => textHas(n, q) || holdsAll(n, words));
        // A page can be empty with more to come: the server reads a part of the list at a time.
        for (let cursor: string | undefined, n = 1; ; n++) {
          const p = await this.evacuation.identities(office, cursor, undefined, 50, ask);
          if (!mine()) return;
          found.push(...p.items.filter(named));
          left += p.unavailable ?? 0;
          if (!p.next_cursor || seen.has(p.next_cursor)) break;
          if (n >= SEARCH_PAGES) {
            more = true;
            break;
          }
          seen.add(p.next_cursor);
          cursor = p.next_cursor;
        }
      } else {
        // Edge check J13 (25 Dec 2026): the server isn't asked, so "No family found" would be wrong.
        this.results.set([]);
        this.searched.set('');
        this.searchError.set('That is too long to search. Type a name of up to 100 characters.');
        return;
      }
      this.results.set(found);
      this.leftOut.set(left);
      this.partly.set(more);
      this.searched.set(q);
    } catch (e) {
      if (!mine()) return;
      this.results.set([]);
      this.searched.set('');
      this.searchError.set(
        e instanceof ApiError && e.status === 404 ? 'No family has this code. Check it, or type a name instead.' : said(e),
      );
    } finally {
      if (mine()) this.searching.set(false);
    }
  }
  scanned(value: string) {
    const code = parseFamilyRecordLocator(value, 'scan');
    this.type(code.ok ? code.readable : '');
    if (code.ok) {
      void this.search();
      return;
    }
    // 25 Dec 2026: a family's other QRs read well too; say which one this is, as the relief scanner does.
    const other = reliefReferenceValid(reliefReferenceFromTyped(value))
      ? 'This is the family’s relief QR, not their QR for check-in.'
      : /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value)
        ? 'This is a Resident ID, not the family’s QR for check-in.'
        : 'This QR code isn’t a family’s code.';
    this.searchError.set(other + ' Type a name instead.');
  }
  private clearSearch() {
    this.type('');
    this.partly.set(false);
    this.adding.set(false);
    this.addedNote.set('');
  }
  /** The family's people by first name: the family's name is already the row's heading. */
  people(f: EvacIdentity) {
    return f.display.members.map((m) => ({ id: m.member_id, name: givenName(m.name, f.display.family_name), head: m.is_head }));
  }
  private inside(f: EvacIdentity): number {
    return f.registration?.present_member_ids.filter((id) => f.member_ids.includes(id)).length ?? 0;
  }
  private elsewhere(f: EvacIdentity) {
    return !!f.registration && f.registration.id === null;
  }
  stateOf(f: EvacIdentity): string {
    const n = this.inside(f),
      all = f.member_ids.length;
    return this.elsewhere(f)
      ? 'registered by another office, so only that office can check them in'
      : !n
        ? 'not checked in'
        : n === all
          ? 'checked in'
          : n + ' of ' + all + ' checked in';
  }
  canOpen(f: EvacIdentity) {
    return this.canManage() && !this.elsewhere(f) && this.inside(f) < f.member_ids.length;
  }
  /** Opens a family found: its own registration, or a new one under this person's office. `everyone` ticks them all. */
  async open(f: EvacIdentity, everyone = false) {
    if (this.opening() || !this.canManage()) return;
    const epoch = this.epoch;
    this.opening.set(f.family_id);
    this.searchError.set('');
    try {
      let id = f.registration?.id ?? '';
      if (!id) {
        const uuid = this.registrations.get(f.family_id) ?? crypto.randomUUID();
        this.registrations.set(f.family_id, uuid);
        try {
          id = (await this.evacuation.register(f.family_id, this.office(), uuid)).snapshot.id;
        } catch (e) {
          if (!(e instanceof ApiError) || e.code !== 'EVAC_FAMILY_EXISTS') throw e;
          // Someone registered them since this search.
          id = (await this.evacuation.identity(f.family_id, this.office())).registration?.id ?? '';
          if (!id) throw Error('Another office registered this family. Ask that office to check them in.');
        }
      }
      if (epoch === this.epoch) await this.openRegistration(id, everyone);
    } catch (e) {
      if (epoch === this.epoch) this.searchError.set(said(e));
    } finally {
      if (epoch === this.epoch) this.opening.set('');
    }
  }
  /**
   * Add family finished: the dialog closes, the page says the family is saved, and the new family opens like one that was
   * found, with everyone ticked: they came to the desk together (test matrix S2.22, S3.12, S5.7). A family whose record
   * couldn't be read under this person's access is looked up by the head's name instead.
   */
  async added(f: AddedFamily) {
    this.adding.set(false);
    this.addedNote.set(
      (f.people === 1 ? f.head + ' is saved' : 'The ' + f.last + ' family is saved, ' + plural(f.people, 'person', 'people')) +
        (f.residentNo ? ' (' + f.residentNo + ')' : '') +
        '. ' +
        (f.family ? 'Check them in below.' : 'Find them below to check them in.') +
        (f.noBirthDate?.length ? ' Still to add later, in Residents: the date of birth of ' + nameList(f.noBirthDate) + '.' : ''),
    );
    this.toasts.success((f.people === 1 ? f.head + ' is saved.' : 'The ' + f.last + ' family is saved.') + ' Check them in now.');
    if (!f.family) {
      this.type(f.head);
      void this.search();
      return;
    }
    const epoch = this.epoch;
    try {
      const found = await this.evacuation.identity(f.family, this.office());
      if (epoch === this.epoch) await this.open(found, true);
    } catch (e) {
      if (epoch === this.epoch) this.searchError.set('The family is saved, but couldn’t be opened. Search for it by name. ' + said(e));
    }
  }

  // ---- Family ----
  async openRegistration(id: string, everyone = false) {
    this.clearFamily();
    const epoch = this.epoch,
      mine = () => epoch === this.epoch && this.aggregateId() === id;
    this.camera.update((n) => n + 1);
    this.aggregateId.set(id);
    this.starting.set(true);
    try {
      const c = await this.arrivals.context();
      if (!mine()) return;
      if (c.contract !== 'S06-ARRIVAL-1' || c.actor.person_id !== this.access.current().id || !this.actual())
        throw Error('Your sign-in changed. Reload the page and try again.');
      await this.model.connect(c.actor, id);
      if (!mine()) return;
      const here = this.members().filter((m) => m.eligible);
      if (here.length === 1 || everyone) this.picked.set(here.map((m) => m.id));
      await this.readNeeds();
      if (mine()) this.readRooms(0);
    } catch (e) {
      if (mine()) this.problem.set(said(e));
    } finally {
      if (mine()) {
        this.starting.set(false);
        this.focusOn('#ci-family');
      }
    }
  }
  private clearFamily() {
    clearTimeout(this.readTimer);
    this.readEpoch++;
    this.model.destroy();
    this.aggregateId.set('');
    this.starting.set(false);
    this.reading.set(false);
    this.recording.set(false);
    this.picked.set([]);
    this.roomChoice.set('');
    this.check.set('');
    this.checkText.set('');
    this.inPerson.set(false);
    this.noneNeeds.set(false);
    this.answers.set({});
    this.needsRecord.set(null);
    this.closeNeeds();
    this.problem.set('');
    this.done.set(null);
    this.typed.settled();
  }
  chooseCheck(value: string) {
    this.check.set(value);
    this.problem.set('');
    if (value === OTHER_CHECK) this.focusOn('[name=ci-source-other]');
    else this.checkText.set('');
  }
  /** Back to the search for the next family. A family opened by its own address leaves that address. */
  async searchAgain() {
    if (this.recording() || !this.typed.leave()) return;
    if (this.params()?.get('id')) {
      const queryParams = this.centreId() ? { center: this.centreId() } : {};
      await this.router.navigate(['/sakuna/evacuee-monitoring/checkin'], { queryParams });
      return;
    }
    this.clearFamily();
    this.clearSearch();
    this.readReadiness();
    this.focusSearch();
  }
  given(id: string) {
    return givenName(this.members().find((m) => m.id === id)?.name ?? '', this.familyName());
  }
  memberState(m: { state: string; eligible: boolean; centre_name: string | null }): string {
    if (m.eligible) return this.picked().length ? 'Not here yet' : '';
    return m.state === 'present' ? 'Checked in' + (m.centre_name ? ' at ' + m.centre_name : '') : 'On the way to another center';
  }
  tick(id: string, on: boolean) {
    if (this.recording()) return;
    this.picked.update((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
    this.inPerson.set(false);
    // "No one needs help" was said about the people ticked then.
    if (on) this.noneNeeds.set(false);
    this.problem.set('');
    this.readRooms();
  }
  /** 28 Dec 2026: most families come whole. One press ticks everyone who can still be checked in; one more takes it back. */
  readonly canCome = computed(() => this.members().filter((m) => m.eligible));
  readonly allHere = computed(() => this.canCome().every((m) => this.picked().includes(m.id)));
  tickAll() {
    if (this.recording()) return;
    this.picked.set(this.allHere() ? [] : this.canCome().map((m) => m.id));
    this.inPerson.set(false);
    this.noneNeeds.set(false);
    this.problem.set('');
    this.readRooms();
  }
  chooseRoom(id: string) {
    this.roomChoice.set(id);
    this.inPerson.set(false);
    this.problem.set('');
  }
  /** An approval may be back, or a place free, since the rooms were read. */
  checkRooms() {
    // The family changed and couldn't be read again: no room is read until it is, so the family is read first.
    if (this.model.conflict()) return void this.readAgain([...this.picked()]);
    this.inPerson.set(false);
    this.problem.set('');
    this.readRooms(0);
  }
  /** The free places for the people ticked: the room's, or the whole center's when those are fewer. */
  private roomFree(c: NACentre, r: NARoom): number | null {
    const known = [r.counts.available, c.counts.available].filter((n): n is number => typeof n === 'number');
    return known.length ? Math.max(0, Math.min(...known)) : null;
  }
  /**
   * FA-4 (25 Dec 2026): why a room can't take the people ticked; none when it can. While someone's needs aren't recorded the
   * server says only that, so a new family filled in the whole form and pressed Record arrival before it read "Full". The
   * approval, the room and its limits come with that answer, so the same checks are made here, in the server's order.
   */
  private roomReasons(c: NACentre, r: NARoom): string[] {
    const own = blockingReasons(r.reasons);
    if (own.length || r.allowed) return own;
    const centre = blockingReasons(c.reasons);
    if (centre.length) return centre;
    if (r.limit === null || !r.support_summary.split(' · ').includes('Ready for use')) return ['ARRIVAL_ROOM_UNAVAILABLE'];
    const free = this.roomFree(c, r);
    return free !== null && free < this.picked().length ? ['ARRIVAL_CAPACITY'] : [];
  }
  /** Reads the rooms for the people ticked: the newest ticks win, one read at a time. */
  private readRooms(wait = READ_WAIT) {
    clearTimeout(this.readTimer);
    const epoch = ++this.readEpoch;
    this.reading.set(this.picked().length > 0 && this.canManage());
    if (!this.reading()) return;
    this.readTimer = setTimeout(() => {
      this.reader = this.reader.then(() => (epoch === this.readEpoch ? this.readNow(epoch) : undefined));
    }, wait);
  }
  private async readNow(epoch: number) {
    const mine = () => epoch === this.readEpoch;
    try {
      this.model.error.set('');
      const want = this.picked();
      for (const id of this.model.selected()) if (!want.includes(id)) this.model.chooseMember(id, false);
      for (const id of want) if (!this.model.selected().includes(id)) this.model.chooseMember(id, true);
      await this.model.options();
      // The centers come ten at a time, by name: read on until this one is there.
      while (mine() && !this.centreOption() && !this.model.error() && this.model.context()?.next_cursor) {
        const before = this.model.context()!.next_cursor;
        await this.model.loadMoreOptions();
        if (this.model.context()?.next_cursor === before) break;
      }
      const limit = this.centreOption()?.limit;
      if (mine() && typeof limit === 'number') this.limit.set(limit);
      // FI-6: no room here can take them, so read on through the other centers to name those that can.
      for (let n = 0; n < OTHER_PAGES && mine() && !this.recording() && this.centreOption() && !this.room(); n++) {
        const before = this.model.context()?.next_cursor;
        if (!before || this.model.error()) break;
        await this.model.loadMoreOptions();
        if (this.model.context()?.next_cursor === before) break;
      }
    } finally {
      if (mine()) {
        this.reading.set(false);
        if (this.problem() === ROOMS_READING || (this.problem() === NEEDS_FIRST && !this.unknownPeople().length)) this.problem.set('');
      }
    }
  }

  // ---- Needs ----
  private async readNeeds() {
    const family = this.model.current()?.aggregate.family_id;
    if (!family || !this.canRecordNeeds()) return;
    try {
      const b = await this.injector.get(VulnerabilityApi).family(family);
      if (this.model.current()?.aggregate.family_id === family) this.needsRecord.set(b);
    } catch {
      // The room read still says whose needs are unknown, and Record arrival reads this again.
    }
  }
  private known(id: string, kind: NeedKind): NeedAnswer | null {
    const m = this.needsRecord()?.state.members.find((x) => x.individual_id === id);
    if (m) return m[kind];
    const n = this.members().find((x) => x.id === id)?.needs;
    return n ? { status: n[kind], help: '' } : null;
  }
  /** "Medical support: daily medicine", for the needs recorded or just typed. */
  needLines(id: string): string[] {
    return NEED_KINDS.map((k) => ({ k, a: this.answers()[id]?.[k] ?? this.known(id, k) }))
      .filter((x) => x.a?.status === 'required')
      .map((x) => NEED_LABELS[x.k] + (x.a!.help ? ': ' + x.a!.help : ''));
  }
  openNeeds(id: string) {
    const of = (k: NeedKind): NeedAnswer => {
      const a = this.answers()[id]?.[k] ?? this.known(id, k);
      return a && a.status !== 'unknown' ? { status: a.status, help: a.help } : { status: 'none', help: '' };
    };
    this.needsProblem.set('');
    this.needsGap.set('');
    const form = { medical: of('medical'), mobility: of('mobility'), assisted: of('assisted') };
    this.needsAtOpen = JSON.stringify(form);
    this.needsForm.set(form);
    this.needsFor.set(id);
  }
  setNeed(kind: NeedKind, change: Partial<NeedAnswer>) {
    if (this.needsGap() === kind) this.needsGap.set('');
    this.needsForm.update((f) => f && { ...f, [kind]: { ...f[kind], ...change } });
  }
  /** Escape, Cancel or a press beside the box: what was typed or chosen in it is asked about first. */
  dismissNeeds() {
    if (this.needsTyped() && !confirm('Close and discard what you entered about their needs?')) return;
    this.closeNeeds();
  }
  private needsAtOpen = '';
  /** The open needs box once something in it was changed: it opens filled in with what is known, which nobody typed. */
  private needsTyped(): Needs | null {
    const f = this.needsForm();
    return JSON.stringify(f) === this.needsAtOpen ? null : f;
  }
  private closeNeeds() {
    this.needsFor.set('');
    this.needsForm.set(null);
  }
  saveNeeds() {
    const f = this.needsForm();
    if (!f) return;
    const gap = NEED_KINDS.find((k) => f[k].status === 'required' && !f[k].help.trim());
    this.needsGap.set(gap ?? '');
    if (gap) return this.needsProblem.set(NEED_LABELS[gap] + ': say what help is needed.');
    // 25 Dec 2026: the needs left alone were sent too, so one that someone else had just saved was put back without a word.
    const id = this.needsFor(),
      open = JSON.parse(this.needsAtOpen) as Needs,
      mine = NEED_KINDS.filter((k) => this.answers()[id]?.[k] || !sameNeed(f[k], open[k]));
    this.answers.update((a) => ({ ...a, [id]: Object.fromEntries(mine.map((k) => [k, f[k]])) as Partial<Needs> }));
    this.problem.set('');
    this.closeNeeds();
    // Test matrix D3.8: the server checks the rooms against the needs on record, so a changed need is written at once
    // and the rooms read again. A need saved by mistake can then be taken back here, and the rooms follow it.
    if (this.needsRecord()) {
      const before = this.needsWrite;
      this.needsWrite = this.writeNow(id, before);
    }
  }
  /** One person's needs, as just saved in the dialog, written to the record; then the rooms are read for them again. */
  private async writeNow(id: string, before: Promise<void>) {
    const epoch = this.epoch,
      family = this.aggregateId(),
      name = this.given(id),
      mine = () => epoch === this.epoch && this.aggregateId() === family;
    clearTimeout(this.readTimer);
    this.readEpoch++;
    this.reading.set(true);
    try {
      await before;
      if (mine()) {
        await this.writeNeeds(false, [id]);
        // By now the desk may have gone on to the next family: whose needs they are stands in the line.
        this.toasts.success(`${name}’s needs are saved.` + (mine() ? ' The rooms are checked for them now.' : ''));
      }
    } catch (e) {
      const why = said(e);
      if (mine())
        this.problem.set(
          why.startsWith(NEED_TAKEN) ? why : why + ' Their needs weren’t saved yet: open them again beside their name and press Save.',
        );
    } finally {
      if (mine() && !this.recording()) this.readRooms(0);
    }
  }
  /** The write of a need changed in the dialog, if one is on its way: Record arrival waits for it. */
  private needsWrite: Promise<void> = Promise.resolve();
  /** Saves what was just said about needs to the family's record: only what changed, for the people ticked (or `only`). */
  private async writeNeeds(again = false, only?: readonly string[]): Promise<void> {
    if (!this.needsRecord() && (this.unknownPeople().length || Object.keys(this.answers()).length)) {
      await this.readNeeds();
      if (!this.needsRecord()) throw Error('Their needs record couldn’t be read. Try again.');
    }
    const b = this.needsRecord();
    if (!b) return;
    const people = only ?? this.picked(),
      sent = this.answers();
    const members = b.state.members
      .filter((m) => people.includes(m.individual_id))
      .map((m) => {
        const next = structuredClone(m),
          typed = this.answers()[m.individual_id];
        for (const k of NEED_KINDS) {
          const a = typed?.[k] ?? (m[k].status === 'unknown' ? { status: 'none' as const, help: '' } : m[k]);
          next[k] = { status: a.status, help: a.status === 'required' ? a.help.trim() : '' };
        }
        return { m, next };
      })
      .filter(({ m, next }) => NEED_KINDS.some((k) => m[k].status !== next[k].status || m[k].help !== next[k].help))
      .map(({ next }) => next);
    if (!members.length) return this.forget(people, sent);
    const api = this.injector.get(VulnerabilityApi);
    try {
      this.needsRecord.set(await api.save(b.state.family_id, { expected_version: b.state.version, members }));
      this.forget(people, sent);
    } catch (e) {
      if (again || !(e instanceof ApiError) || e.code !== 'VERSION_CONFLICT') throw Error(vulnerabilityError(e));
      const now = await api.family(b.state.family_id);
      this.needsRecord.set(now);
      const theirs = this.takeTheirs(b, now);
      // What nobody else changed is saved all the same, before theirs is shown.
      try {
        await this.writeNeeds(true, only);
      } catch (x) {
        throw theirs ? Error(said(x) + ' ' + theirs) : x;
      }
      if (theirs) throw Error(theirs);
    }
  }
  /**
   * What is on the record now is no longer this desk's answer (25 Dec 2026): kept, it went over a later correction by
   * someone else. One given again while the save was on its way stays.
   */
  private forget(people: readonly string[], sent: Record<string, Partial<Needs>>) {
    this.answers.update((a) => Object.fromEntries(Object.entries(a).filter(([id, n]) => !people.includes(id) || n !== sent[id])));
  }
  /**
   * The same need changed here and by someone else: this desk's answer goes and theirs is shown, for everyone it happened
   * to, so nothing goes over it until it was looked at. '' when nobody's was.
   */
  private takeTheirs(before: VulnerabilityBundle, now: VulnerabilityBundle): string {
    const theirs = now.state.members
      .filter((m) => {
        const was = before.state.members.find((x) => x.individual_id === m.individual_id),
          mine = this.answers()[m.individual_id];
        return !!was && NEED_KINDS.some((k) => !!mine?.[k] && !sameNeed(m[k], was[k]) && !sameNeed(m[k], mine[k]));
      })
      .map((m) => m.individual_id);
    if (!theirs.length) return '';
    this.answers.update((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !theirs.includes(id))));
    const needs = (id: string) => this.needLines(id).join('; ') || 'none';
    return theirs.length === 1
      ? `${NEED_TAKEN}${this.given(theirs[0])} needs: ${needs(theirs[0])}. Yours wasn’t saved. Look at it beside the name, and change it there if it isn’t right.`
      : `${NEED_TAKEN}${nameList(theirs.map((id) => this.given(id)))} need. ${theirs.map((id) => this.given(id) + ': ' + needs(id)).join('. ')}. Yours weren’t saved. Look at them beside the names, and change them there if they aren’t right.`;
  }

  // ---- Record ----
  private missing(): string {
    const gaps = [
      ...(this.picked().length ? [] : ['tick who is here']),
      ...(this.toAsk().length && !this.noneNeeds() ? ['say if anyone needs help'] : []),
      ...(this.source() ? [] : [(this.check() ? 'write' : 'choose') + ' how you checked who they are']),
      ...(this.inPerson() ? [] : ['tick that they are here in person']),
    ];
    return gaps.length ? 'Before you record: ' + gaps.join(', ') + '.' : '';
  }
  async record() {
    if (this.recording() || !this.canManage() || this.pending() || this.model.storageError()) return;
    this.problem.set('');
    if (this.unknownPeople().length && !this.canRecordNeeds()) {
      // Practice run RG14 (26 Dec 2026): a colleague may have recorded them since, and the page never looked again.
      this.readRooms(0);
      return this.problem.set(NEEDS_FIRST);
    }
    const gap = this.missing();
    if (gap) return this.problem.set(gap);
    if (!this.centreId()) return this.problem.set('Before you record: choose the center.');
    const room = this.room()?.id;
    if (!room) {
      const why = this.noRoom();
      // The last reading failed, so they are read again: "still being read" stayed there for good on a weak signal.
      if (this.roomsUnread()) this.checkRooms();
      return this.problem.set(why || ROOMS_READING);
    }
    const epoch = this.epoch,
      id = this.aggregateId(),
      people = [...this.picked()],
      mine = () => epoch === this.epoch && this.aggregateId() === id;
    this.held.set(this.rooms());
    this.recording.set(true);
    try {
      await this.needsWrite;
      if (!mine()) return;
      clearTimeout(this.readTimer);
      this.readEpoch++;
      await this.reader;
      await this.writeNeeds();
      if (!mine()) return;
      // Read once more for exactly these people, so the room, the limit and the approval are the current ones.
      await this.readNow(++this.readEpoch);
      if (!mine()) return;
      this.stopOnError();
      if (this.unknownPeople().length) throw Error(checkInReason('ARRIVAL_NEEDS_UNKNOWN'));
      const centre = this.centreOption(),
        found = centre?.rooms.find((r) => r.id === room);
      if (!centre?.allowed || !found?.allowed)
        throw Error(
          this.heldElsewhere()?.text ??
            checkInReason([...(centre?.reasons ?? []), ...(found?.reasons ?? []), 'ARRIVAL_ROOM_UNAVAILABLE'][0]),
        );
      this.model.chooseRoom(centre.id, room);
      for (const step of [() => this.model.save(), () => this.model.attest(this.source()), () => this.model.arrive()]) {
        await step();
        if (!mine()) return;
        this.stopOnError();
      }
      this.finish();
    } catch (e) {
      if (!mine()) return;
      this.problem.set(said(e));
      if (this.pending()) return;
      await this.readAgain(people);
      if (mine() && this.allIn()) this.problem.set(this.allInWords());
    } finally {
      if (mine()) this.recording.set(false);
    }
  }
  /** Two desks at two centers (26 Dec 2026): the late one is told which center has them, and what to do if they are here. */
  private allInWords() {
    const inside = this.members().filter((m) => m.state === 'present' && m.centre_id);
    if (inside.every((m) => m.centre_id === this.centreId())) return ALL_IN;
    const name = (m: (typeof inside)[number]) =>
        m.centre_name ?? this.centres().find((c) => c.id === m.centre_id)?.name ?? 'another center',
      where = nameList([...new Set(inside.map(name))]);
    return `They are checked in already, at ${where}, so nothing was recorded twice. If they are here now, press Open family, then Review family transfer.`;
  }
  private stopOnError() {
    if (this.model.conflict()) throw Error(CHANGED);
    if (this.model.error()) throw Error(this.model.error());
  }
  /** After a refusal the family is read again: what was typed stays, and the in-person tick is asked again. */
  private async readAgain(people: string[]) {
    if (this.model.conflict()) await this.model.refresh();
    this.picked.set(people.filter((id) => this.members().some((m) => m.id === id && m.eligible)));
    this.inPerson.set(false);
    this.readRooms(0);
  }
  private finish() {
    const r = this.model.receipt();
    if (r?.kind !== 'arrive' || !r.selection) throw Error('The arrival wasn’t recorded. Press Record arrival again.');
    const s = r.selection,
      c = r.counter_results.find((x) => x.centre_id === s.placement.centre_id)?.counts,
      name = this.familyName();
    if (c && s.placement.centre_id === this.centreId()) this.after.set({ people: c.present, reserved: c.reserved });
    this.addedNote.set('');
    const free = this.free(),
      inside = c && 'Now inside: ' + plural(c.present, 'person', 'people') + ', ' + plural(c.present_families, 'family', 'families'),
      reference = admissionReference('arrival', r.client_uuid);
    // Kept on this computer so the incident's admission step can offer it as a choice (the server has no such list).
    rememberAdmission(r.acting_person_id, {
      reference,
      kind: 'arrival',
      recorded_at: r.recorded_at,
      centre_label: s.centre_label,
      room_label: s.room_label,
      people: s.member_ids.length,
    });
    this.done.set({
      family: name.replace(/\s+family$/i, ''),
      who: nameList(
        this.members()
          .filter((m) => s.member_ids.includes(m.id))
          .map((m) => givenName(m.name, name)),
      ),
      room: s.room_label,
      at: dateTime(r.recorded_at),
      inside: inside ? inside + (free === null ? '' : ' · ' + plural(free, 'place', 'places') + ' free') : '',
      rest: this.members()
        .filter((m) => m.eligible)
        .map((m) => m.id),
      registration: r.aggregate_id,
      needsFamily: r.family_id,
      reference,
    });
    this.typed.settled();
    this.toasts.success(
      this.familyTitle() +
        (s.member_ids.length === 1 ? ': 1 person' : ': ' + s.member_ids.length + ' people') +
        ' checked in' +
        (s.room_label ? ', ' + s.room_label : '') +
        '.',
    );
    this.focusOn('#ci-done');
  }
  /** "Check in Consolacion", or "Check in the other 2": the family members who are not here. */
  restOf(names: string[]) {
    return 'Check in ' + (names.length === 1 ? names[0] : 'the other ' + names.length);
  }
  restLabel(ids: string[]) {
    return ids.length === 1 ? 'Check in ' + this.given(ids[0]) : 'Check in the others';
  }
  /** The rest of the same family, read again. One person left is ticked already. */
  checkInRest() {
    return this.openRegistration(this.aggregateId());
  }
  /**
   * An earlier press whose answer never came: asks the server what it saved. Nothing is sent again. CI-1 (25 Dec 2026): one
   * the server never got stopped every other family at the desk for good; now the desk is free again, the same people ticked.
   */
  async recover() {
    const epoch = this.epoch,
      id = this.aggregateId(),
      ticked = [...this.picked()];
    this.problem.set('');
    await this.model.recover();
    if (epoch !== this.epoch || id !== this.aggregateId()) return;
    if (this.pending()) return this.problem.set('We still can’t tell what was saved. Check again in a moment. Nothing is sent twice.');
    const saved = this.model.receipt(),
      people = saved ? [...this.model.selected()] : ticked;
    if (saved?.kind === 'arrive') return this.finish();
    await this.readAgain(people);
    this.problem.set(
      this.allIn()
        ? this.allInWords()
        : people.some((p) => !this.picked().includes(p))
          ? CHANGED
          : (saved ? '' : 'It was not saved. ') +
            'They are not checked in yet. ' +
            (people.length ? 'Fill in the rest' : 'Tick who is here') +
            ', then press Record arrival again.',
    );
  }
}
