import { plainKey } from '../../core/plain-words';
import { DidNote } from '../../core/did-note';
import { Location, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild, viewChildren } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import {
  DamageApi,
  DamageAssessment,
  DamageBundle,
  DamageContent,
  DamageContext,
  DamageEvent,
  DamageEvidence,
  DamageFamily,
  DamageFile,
  DamageHistory,
  DamageNeed,
  DamageOwner,
  DamagePage,
  DAMAGE_LABELS,
  DamageFact,
  allDamageAssessments,
  allDamageEvents,
  damageDateRefused,
  damageFacts,
  damageFilled,
  damageError,
  damageFigures,
  damageVersionClash,
  emptyDamageContent,
  familiesOf,
  noAnswerLine,
  notSeenYet,
  ON_SITE,
  PHONE_CALL,
} from '../../core/damage-api';
import { noAnswer } from '../../core/lost-answer';
import { reliefLocalTime, reliefTimeFromPHT } from '../../core/relief-time';
import { damageCountWarnings, damageFieldLabels, damageValueProblems } from '../../core/damage-checks';
import { NEED_NAMES, needOffice, needUnit } from '../../core/damage-needs';
import { dropDamageDraft, keepDamageDraft, keptDamageDraft } from '../../core/damage-draft';
import { DisasterStates, currentFirst, eventChoice, isEnded, readDisasterStates } from '../../core/disaster-states';
import { DisastersApi, canReadDisasters } from '../../core/disasters-api';
import { barangayName } from '../../core/barangays';
import { NotHere } from '../not-here';
import { DamageOriginal } from './damage-original';
import { DamageReport } from './damage-report';
import { DamageBarangayRecords } from './damage-barangay-records';
import { DamageEventForm } from './damage-event-form';
import { BoardTab, BoardTabs } from '../board/board-kit';
import { Icon } from '../../core/ui';
interface UploadJob {
  id: string;
  file: File;
  /** `refused`: a kind or size the server never takes, so there is nothing to try again. */
  state: 'pending' | 'uploaded' | 'failed' | 'refused';
  message: string;
  fileId?: string;
}
import { PageParts } from '../page-parts';
import { BannerFigure, PageFrame } from '../page-frame';
import { tabByKey } from '../../core/nav';
import { dateTime, ManilaPipe, manilaDay, timeOfDay } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { TypedParts, typedWork } from '../../core/typed-work';
import { InfoTip } from '../info-tip';
import { DAMAGE_STATUS } from '../../core/status';
import { ServerClock } from '../../core/server-clock';
import { WhoCanNote } from './who-can';
/** What was just done on this page, so the next step can be offered beside the message (FI-27). */
type Done = '' | 'submit' | 'validate' | 'correction';
type DamageKind = keyof typeof DAMAGE_LABELS;
/** One save as it was sent, so it can be sent again exactly the same. */
interface SentSave {
  /** The disaster, the office and the barangay it was for. */
  place: string;
  /** What it saves, as text. */
  data: string;
  send: (guard: () => boolean) => Promise<DamageBundle>;
}
const KEPT = 'What you typed is kept on this page as long as it stays open.';
/** How checked: the ticked answers are saved together as text ("Site visit; Others text"), as a typed answer always was. */
export const WAYS = [...ON_SITE, PHONE_CALL, 'Barangay report', 'Photos or video'];
const JOIN = '; ';
const MOMENTS: Record<string, string> = {
  create: 'Started',
  submit: 'Sent for review',
  correction: 'Returned',
  validate: 'Validated',
};
const MOMENT_ICONS: Record<string, string> = { create: 'edit', submit: 'send', correction: 'rotate', validate: 'tick' };
const PLACE = 'Where and counts',
  DAMAGE = 'Damage and needs',
  LAST = 'Check and send';
/** Sakuna is the MDRRMO's work, so its office is filled in without asking (owner, 17 Dec 2026). The server sends only a name. */
const drrmOffice = (list: { id: string; name: string }[]) => list.find((o) => /disaster risk reduction/i.test(o.name));
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/** DMG-2 (25 Dec 2026): why the Summary leaves a validated report out. The server sends only these keys. */
const NOT_COUNTED: Record<string, string> = {
  identity_source_changed:
    'The record of a family chosen in it changed after it was validated, for example with a new member or a move to another barangay.',
  evidence_unavailable: 'One of its files can’t be opened.',
  current_revision_not_validated: 'Its latest version isn’t validated yet.',
};
/** The last choice: what is needed is typed. */
const OTHERS = 'Others';
/** The listed needs, each with its one unit and the office that hands it out (core/damage-needs.ts). */
const COMMON_NEEDS = NEED_NAMES;
/** Now, to the minute: a new report starts on it (FI-27). */
const minuteOf = (at: number) => new Date(Math.floor(at / 60_000) * 60_000).toISOString();
@Component({
  selector: 'app-live-damage',
  imports: [
    DidNote,
    NgTemplateOutlet,
    WhoCanNote,
    ManilaPipe,
    FormsModule,
    RouterLink,
    DamageOriginal,
    DamageReport,
    DamageBarangayRecords,
    DamageEventForm,
    BoardTabs,
    Icon,
    PageFrame,
    PageParts,
    InfoTip,
    NotHere,
  ],
  templateUrl: './damage-live.html',
  styleUrls: ['../vulnerability.css', '../centres.css', './damage-live.css'],
  providers: [TypedParts],
})
export class LiveDamagePage {
  readonly api = inject(DamageApi);
  private readonly disasters = inject(DisastersApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  readonly view = this.route.snapshot.data['view'] as string;
  readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly context = signal<DamageContext | null>(null);
  /** Sakuna review (23 Dec 2026): the Barangay box lists the barangays A to Z, not in the server's order. */
  readonly barangayOptions = computed(() => [...(this.context()?.barangays ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en')));
  /** The Office box is only for someone assigned to other offices and not to the MDRRMO. */
  readonly pickOffice = computed(() => {
    const offices = this.context()?.offices;
    return !this.bundle() && !!offices && offices.length !== 1 && !drrmOffice(offices);
  });
  readonly events = signal<DamageEvent[]>([]);
  /** Each disaster's state, so an ended one is marked and listed last (matrix G); empty when it can't be read. */
  readonly states = signal<DisasterStates>(new Map());
  /** The disasters to choose from: the ones still going on first, newest first, the ended ones last and marked "(ended)". */
  readonly eventOptions = computed(() =>
    currentFirst(this.events(), this.states()).map((e) => ({ ...e, label: eventChoice(e, this.states()) })),
  );
  /** The chosen disaster has ended: said under the box. */
  readonly eventEnded = computed(
    () => !!this.eventId() && isEnded(this.states(), this.events().find((e) => e.id === this.eventId()) ?? this.eventId()),
  );
  /** N20: a link named a disaster that isn't in the list, so none is chosen for the person, and the page says so. */
  readonly eventMissing = signal(false);
  /** M7: the report in the address is outside the person's barangays, or not there. */
  readonly notHere = signal<'' | 'outside' | 'gone'>('');
  /** Every report of the chosen disaster (read with the banner's figures): the next barangay and the next report waiting. */
  readonly eventRows = signal<DamageAssessment[]>([]);
  /** What was just done here, for the next step beside the message (FI-27). */
  readonly done = signal<Done>('');
  readonly tab = tabByKey('sakuna')!;
  /** The banner's figures, for the event of this assessment. */
  readonly figures = signal<BannerFigure[]>([]);
  readonly addingEvent = signal(false);
  private readonly newDisaster = viewChild(DamageEventForm);
  /** "+ New disaster" opens the card; pressed again it closes it, asking first when something was typed there. */
  toggleNewDisaster() {
    const form = this.newDisaster();
    if (form) form.cancel();
    else this.addingEvent.set(!this.addingEvent());
  }
  readonly eventId = signal('');
  readonly officeId = signal('');
  readonly barangayId = signal('');
  readonly bundle = signal<DamageBundle | null>(null);
  readonly draft = signal<DamageContent | null>(null);
  readonly latest = signal<DamageBundle | null>(null);
  readonly history = signal<DamageHistory[]>([]);
  readonly historyError = signal('');
  readonly families = signal<DamageFamily[]>([]);
  readonly familyCursor = signal<string | null>(null);
  /** The first families of this barangay arrived, so a chosen one can be looked for in the list. */
  private readonly familiesRead = signal(false);
  readonly referenceError = signal('');
  readonly owners = signal<Record<string, DamageOwner>>({});
  /** Who can follow up a need in this office and barangay, for the picker. */
  readonly ownerChoices = signal<DamageOwner[]>([]);
  /** 30 Dec 2026: every name was read. Until then a saved person is not "No longer available here". */
  readonly ownersRead = signal(false);
  readonly ownersMissing = computed(
    () =>
      this.editable() &&
      !this.ownersRead() &&
      !this.referenceBusy() &&
      !!this.officeId() &&
      !!this.barangayId() &&
      !!this.draft()?.needs.length,
  );
  /** Categories opened with Add damage and still empty. */
  readonly openKinds = signal<DamageKind[]>([]);
  /** The assessment that stopped a new one: this barangay already has one for the disaster. */
  readonly existing = signal<string | null>(null);
  readonly metadataCache = signal<Record<string, DamageEvidence | DamageFile>>({});
  readonly uploads = signal<UploadJob[]>([]);
  readonly inspected = signal<string[]>([]);
  readonly unavailableFiles = signal<string[]>([]);
  readonly digestRefreshRequired = signal(false);
  readonly busy = signal(true);
  readonly writing = signal(false);
  readonly referenceBusy = signal(false);
  readonly uploading = signal(false);
  readonly conflict = signal(false);
  readonly requiresReload = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  /** How checked, as ticks: the listed ways, and the typed one under Others. */
  readonly wayList = WAYS;
  readonly ways = signal<string[]>([]);
  readonly wayOther = signal(false);
  readonly wayText = signal('');
  /** Next or Save was pressed with a required box empty: those boxes are red until the draft saves. */
  readonly red = signal(false);
  /** The last step was opened: what sending needs is red wherever it is still empty. */
  readonly reached = signal(false);
  /** The step now open, by its name. */
  readonly step = signal('');
  readonly onLast = computed(() => this.step() === LAST);
  /** The note by Next, only on the step that still has a red box. */
  readonly redHere = computed(() => {
    const d = this.draft();
    return this.red() && !!d && this.problem(d) === (this.step() || PLACE);
  });
  readonly dragging = signal(false);
  private readonly parts = viewChild(PageParts);
  readonly commandSource = signal('');
  readonly reason = signal('');
  readonly checks = signal([false, false, false]);
  private readonly typedCards = inject(TypedParts);
  /**
   * Asked about before it is lost (live run L1.7, 25 Dec 2026): a review's reason, and a new report before its first save.
   * Typing on a saved report needs no question: it is kept, and is back when the report opens again (`damage-draft.ts`).
   */
  readonly typed = typedWork<Record<string, unknown>>({
    read: () =>
      this.view === 'review'
        ? { reason: this.reason(), source: this.commandSource() }
        : {
            // The small "Start a disaster record" card on this page.
            disaster: this.typedCards.read(),
            ...(!this.bundle() && { event: this.eventId(), office: this.officeId(), barangay: this.barangayId(), draft: this.draft() }),
          },
    ask: () =>
      this.view === 'review'
        ? 'Your decision on this damage report isn’t saved. Leave this page and discard what you typed?'
        : this.bundle()
          ? 'The new disaster isn’t started yet. Leave this page and discard what you typed?'
          : 'This damage report isn’t saved yet. Leave this page and discard what you entered?',
  });
  /** The choice open in the decision card. A validated report has none until Return for correction is pressed. */
  readonly choice = signal<'' | 'validate' | 'correction'>('');
  readonly canDecide = computed(() => this.municipal() && this.permission('Validate assessment') && !this.sentByMe());
  /** The last time it was sent, from its history. */
  private readonly lastSent = computed(() =>
    this.history()
      .filter((h) => h.action === 'submit')
      .sort((a, b) => a.snapshot.version - b.snapshot.version)
      .at(-1),
  );
  /** Matrix G C1.7.r (24 Dec 2026): the person who sent a report can't also validate or return it; someone else does. */
  readonly sentByMe = computed(() => {
    const b = this.bundle(),
      h = this.lastSent(),
      me = this.context()?.person_id,
      user = this.access.signedIn()?.id;
    return b?.assessment.status === 'submitted' && !!h && ((!!me && h.acting_person_id === me) || (!!user && h.actor_user_id === user));
  });
  /** Matrix S S7.5 (25 Dec 2026): the report's disaster, so a date before its first day is named before saving. */
  private readonly eventOfReport = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);
  /** The date picker starts at the disaster's first day. */
  protected readonly observedMin = computed(() => {
    const day = this.eventOfReport()?.started_on;
    return day ? day + 'T00:00' : null;
  });
  /** Matrix G J22/J24: values the server would refuse, each named by its box. */
  readonly valueProblems = computed(() => {
    const d = this.draft();
    return d && this.editable() ? damageValueProblems(d, this.serverClock.now(), this.eventOfReport()) : [];
  });
  /** The first wrong value on the step now open, said beside Next. */
  readonly badHere = computed(() => {
    const step = this.step() || PLACE,
      bad = this.valueProblems().find((p) => (p.step === 'place' ? PLACE : DAMAGE) === step)?.message;
    return bad ?? (this.red() && this.goneLine() ? 'First press “' + this.goneButton() + '”' : '');
  });
  /**
   * DMG-3 (25 Dec 2026): chosen families that are not registered in this barangay any more, and chosen people who are in no family
   * here. The server refuses every save with them, and they have no box left to untick.
   */
  private readonly gone = computed<{ families: string[]; people: string[] }>(() => {
    const d = this.draft(),
      list = this.families();
    if (!d || !this.familiesRead() || !this.editable() || !this.permission('Edit assessment')) return { families: [], people: [] };
    const families = d.family_ids.filter((id) => !list.some((f) => f.id === id));
    // It may still be further on in the list (`findChosen` reads on).
    if (families.length && this.familyCursor()) return { families: [], people: [] };
    return { families, people: d.person_ids.filter((id) => !list.some((f) => f.people.some((p) => p.id === id))) };
  });
  /** What is said about them, on every step. */
  readonly goneLine = computed(() => {
    const { families, people } = this.gone(),
      n = families.length || people.length;
    if (!n) return '';
    const name = this.bundle()?.assessment.barangay ?? this.barangayOptions().find((b) => b.id === this.barangayId())?.name,
      place = name ? barangayName(name) : 'this barangay';
    const what = !families.length
      ? n === 1
        ? 'A person chosen in this report isn’t in its chosen families any more.'
        : `${n} people chosen in this report aren’t in its chosen families any more.`
      : n === 1
        ? `A family chosen in this report isn’t registered in ${place} any more; it may have moved to another barangay.`
        : `${n} families chosen in this report aren’t registered in ${place} any more; they may have moved to another barangay.`;
    return `${what} The report can’t be saved or sent until you remove ${this.goneIt()}. The counts you typed stay as they are.`;
  });
  private readonly goneIt = computed(() => (this.gone().families.length === 1 ? 'it' : 'them'));
  readonly goneButton = computed(() => `Remove ${this.goneIt()} from the report`);
  /** Matrix G J23: counts that can't both be right, while the report can still be changed. They warn, never block. */
  readonly warnings = computed(() => {
    const d = this.draft();
    return d && this.editable() ? damageCountWarnings(d) : [];
  });
  /** The same checks on the report as it was sent, for the reviewer (G-DATA-5). */
  readonly reviewWarnings = computed(() => {
    const b = this.bundle();
    return b ? damageCountWarnings(b.assessment.data) : [];
  });
  /** FI-27: after sending, the next barangay to file; after a decision, the next report waiting; and the way back. */
  readonly nextSteps = computed<{ label: string; link: string[]; query?: Record<string, string>; primary: boolean }[]>(() => {
    const done = this.done(),
      b = this.bundle();
    if (!done || !b) return [];
    const event = b.assessment.event_id,
      back = { label: 'Back to Damage & needs', link: ['/sakuna/damage-and-needs'], query: { event }, primary: false };
    if (done === 'submit') {
      const filed = new Set([...this.eventRows().map((r) => r.barangay_id), b.assessment.barangay_id]);
      const next = this.barangayOptions().find((x) => !filed.has(x.id));
      return [
        ...(next && this.permission('Edit assessment')
          ? [
              {
                label: 'File ' + barangayName(next.name) + ' next',
                link: this.link('capture'),
                query: { event, barangay: next.id },
                primary: true,
              },
            ]
          : []),
        back,
      ];
    }
    const waiting = this.eventRows()
      .filter((r) => r.status === 'submitted' && r.id !== b.assessment.id)
      .sort((x, y) => (y.data.families ?? -1) - (x.data.families ?? -1));
    return [
      ...(waiting[0] && this.municipal() && this.permission('Validate assessment')
        ? [{ label: 'Review ' + barangayName(waiting[0].barangay) + ' next', link: this.link('review', waiting[0].id), primary: true }]
        : []),
      back,
    ];
  });
  /** The decision card shows its boxes, and then any message beside its button. */
  readonly deciding = computed(() => this.view === 'review' && !!this.bundle() && this.canDecide() && !!this.choice());
  /**
   * DMG-4 (25 Dec 2026): a validated report that is returned counts in no total until it is validated again (the Summary, the
   * disaster's figures and the SitRep count validated reports only). Said where it is returned, and again once it is.
   */
  readonly leavesTotals = computed(() => {
    const a = this.bundle()?.assessment;
    if (a?.status !== 'validated') return '';
    const report = `${barangayName(a.barangay)}’s report${familiesOf(a)}`;
    return `Until it is sent and validated again, ${report} is left out of the Summary, the disaster’s figures and the next SitRep.`;
  });
  /** Everything the choice asks for is there, so its button works. */
  /** G-DATA-5: Validate needs the review note; Return needs only what is to be corrected (the note is optional there). */
  readonly decisionReady = computed(() =>
    this.choice() === 'validate'
      ? !!this.commandSource().trim() && this.allInspected() && this.checks().every(Boolean)
      : !!this.reason().trim(),
  );
  /** A file that is not there whole any more, as the server says it or as it was when opened here. */
  private readonly fileGone = computed(() =>
    (this.bundle()?.evidence ?? []).some((e) => !e.available || this.unavailableFiles().includes(e.id)),
  );
  /** Why the first tick is still locked. */
  readonly filesHint = computed(() => {
    const files = this.bundle()?.evidence ?? [];
    if (this.allInspected()) return '';
    if (!files.length) return 'No file attached, so return it';
    if (this.fileGone()) return 'A file can’t be opened, so return it';
    return files.length === 1 ? 'Open the file first' : 'Open the files first';
  });
  /** DMG-2: the record of a family chosen in the report changed since it was sent, so the server doesn't take a validation of it. */
  private readonly familyChanged = computed(() => !!this.bundle()?.currentness_reasons.includes('identity_source_changed'));
  /** Why a tick is still locked, said under it; nothing once it can be ticked. */
  tickHint(index: number) {
    if (index === 0) return this.filesHint();
    if (index !== 1 || !this.familyChanged()) return '';
    return 'The record of a chosen family changed, so ' + (this.eventEnded() ? 'it can’t be validated' : 'return it');
  }
  /** Who validated it and when, for a validated report. */
  readonly decided = computed(() =>
    this.moments()
      .filter((m) => m.label === MOMENTS['validate'])
      .at(-1),
  );
  /** The last line of the Review page's history: what happens next. */
  readonly nextUp = computed(() => {
    const s = this.bundle()?.assessment.status;
    if (s === 'submitted' && this.sentByMe()) return 'Waiting for another person to validate it';
    if (s === 'submitted') return this.canDecide() ? 'Waiting for your decision' : 'Waiting for the decision';
    return s === 'correction' ? 'Waiting for the corrected report' : s === 'draft' ? 'Not sent yet' : '';
  });
  readonly owner = (id: string) => this.knownOwner(id)?.name ?? (this.ownersRead() ? '' : 'a staff member whose name isn’t read yet');
  /** The chosen families and people by name, when every name is known here; else the card gives only the count. */
  readonly chosenNames = computed(() => {
    const d = this.bundle()?.assessment.data;
    return d
      ? this.factsOf(d, 'rest')
          .filter((f) => ['Families selected', 'People selected'].includes(f.label) && !/^\d+ selected$/.test(f.value))
          .map((f) => f.value)
          .join(' · ')
      : '';
  });
  private readonly models = viewChildren(NgModel);
  private needKeys: string[] = [];
  /** Needs where Others was picked, so the box to type in stays while it is empty. */
  private readonly otherNeeds = signal<string[]>([]);
  private epoch = 0;
  private refs = 0;
  private figuresRun = 0;
  private figuresFor = '';
  /** Changes with the chosen event and with every saved version, so the figures follow what was just saved. */
  private readonly figuresKey = computed(() => [this.eventId(), this.bundle()?.assessment.id, this.bundle()?.assessment.version].join('|'));
  private controller: AbortController | null = null;
  private createKey = crypto.randomUUID();
  private saveKey = crypto.randomUUID();
  private submitKey = crypto.randomUUID();
  private validateKey = crypto.randomUUID();
  private correctionKey = crypto.randomUUID();
  /**
   * RG4g (25 Dec 2026): a save whose answer was lost with the signal; it may have arrived. The next save first sends it again as it
   * was (the server never saves it twice), then puts what was typed since on top of it. Before, one more word typed after a lost
   * "Next" ended in "this barangay already has an assessment", or in "someone saved a newer version" of the person's own report.
   */
  private readonly lost = signal<SentSave | null>(null);
  readonly actor = computed(() =>
    JSON.stringify([this.access.current().id, this.access.current().scope, this.access.current().superAdmin, this.access.current().tabs]),
  );
  readonly canView = computed(
    () => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs') && can(this.access.current(), 'sakuna', 'Damage & needs', 'View'),
  );
  readonly canAddEvent = computed(() => this.municipal() && this.permission('Consolidate assessments'));
  /** The page's two tabs; neither is the open one while an assessment is. */
  readonly views = computed<BoardTab[]>(() => [
    { label: 'Overview', link: '/sakuna/damage-and-needs' },
    ...(this.canAddEvent() ? [{ label: 'Summary', link: '/sakuna/damage-and-needs', query: { view: 'summary' } }] : []),
  ]);
  readonly heading = computed(() => {
    const b = this.bundle();
    if (this.view === 'review') return 'Review an assessment';
    return b ? b.assessment.barangay + ' · ' + this.eventName(b.assessment.event_id) : this.id() ? 'Assessment' : 'New assessment';
  });
  readonly municipal = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  readonly editable = computed(() => !this.bundle() || ['draft', 'correction'].includes(this.bundle()!.assessment.status));
  /** A sent assessment: its name shows in the card, beside Locked (owner, 17 Dec 2026). */
  readonly locked = computed(() => this.view === 'capture' && !this.editable());
  readonly allInspected = computed(() => {
    const b = this.bundle();
    return (
      !!b &&
      (b.evidence.length > 0 || this.phonedOnly()) &&
      !this.digestRefreshRequired() &&
      b.evidence.every((e) => e.available && !this.unavailableFiles().includes(e.id) && this.inspected().includes(e.id))
    );
  });
  readonly localTime = reliefLocalTime;
  readonly commonNeeds = COMMON_NEEDS;
  readonly others = OTHERS;
  readonly facts = (d: DamageContent): DamageFact[] =>
    damageFacts(d, {
      family: (id) => this.families().find((f) => f.id === id)?.name ?? '',
      person: (id) =>
        this.families()
          .flatMap((f) => f.people)
          .find((p) => p.id === id)?.name ?? '',
      owner: (id) => this.owner(id),
    });
  factsOf(d: DamageContent, part: DamageFact['part']) {
    // "None" says nothing on the check step; files always show, since at least one is needed.
    return this.facts(d).filter((f) => f.part === part && f.value !== 'None');
  }
  /** The History line: started, then each time it was sent, returned or validated. Saved drafts are left out. */
  readonly moments = computed(() => {
    const rows = this.history()
      .filter((h) => h.action in MOMENTS)
      .sort((a, b) => a.snapshot.version - b.snapshot.version);
    const lastSent = rows.filter((h) => h.action === 'submit').at(-1);
    return rows.map((h) => ({
      id: h.id,
      label: MOMENTS[h.action],
      icon: MOMENT_ICONS[h.action],
      back: h.action === 'correction',
      who: this.knownOwner(h.acting_person_id)?.name ?? '',
      at: h.recorded_at,
      // Starting and sending carry only the assessment's own source, which is already in it.
      notes: (h.action === 'validate' ? [h.source] : h.action === 'correction' ? [h.snapshot.correction_reason, h.source] : []).filter(
        (note, i, all) => !!note.trim() && all.indexOf(note) === i,
      ),
      earlier: h.action === 'submit' && h !== lastSent,
    }));
  });
  /**
   * Live run L2.4 (25 Dec 2026): on the Review page the history folds while a report waits for its first decision (it says
   * only when it was sent); one that was returned before opens it, and so does a decided report or a history not read.
   */
  readonly historyOpen = computed(
    () => this.bundle()?.assessment.status !== 'submitted' || !!this.historyError() || this.moments().some((m) => m.back),
  );
  /** Beside a folded history: the last thing that happened. */
  readonly lastMoment = computed(() => {
    const m = this.moments().at(-1);
    return m ? m.label + ' ' + this.when(m.at) : '';
  });
  /** An earlier sent version, opened from the History line. */
  readonly openSent = signal('');
  readonly sentThen = computed(() => this.history().find((h) => h.id === this.openSent()));
  readonly shownKinds = computed(() =>
    (this.draft()?.categories ?? [])
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => damageFilled(c) || this.openKinds().includes(c.kind)),
  );
  readonly hiddenKinds = computed(() => {
    const shown = this.shownKinds().map(({ c }) => c.kind);
    return (this.draft()?.categories ?? []).map((c) => c.kind).filter((k) => !shown.includes(k));
  });
  /** What the server asks for before an assessment can be sent, by the names the check step gives them. */
  readonly missing = computed(() => {
    const d = this.draft();
    if (!d || !this.editable()) return [];
    return [
      !d.observed_at && 'Date and time',
      !this.howChecked() && 'How checked',
      !d.source.trim() && 'Reported by',
      !d.evidence_ids.length && !this.photoOptional() && 'Files attached',
    ].filter((v): v is string => !!v);
  });
  /** S14 (26 Dec 2026): a report given by phone or radio, with no visit yet, is sent without a photo. An older server still asks for one. */
  readonly photoOptional = computed(() => {
    const d = this.draft();
    return !!d && !!this.context()?.photo_optional_by_phone && notSeenYet(d);
  });
  /** DMG-5 (25 Dec 2026): what a barangay gives by phone or radio, and a report of no damage, often has no photo to attach. */
  readonly noPhoto = computed(() => {
    const d = this.draft();
    if (!d || !this.editable() || d.evidence_ids.length) return false;
    // A blank count is unknown, not 0.
    return this.ways().includes(PHONE_CALL) || [d.families, d.people, d.houses_total, d.houses_partial].every((n) => n === 0);
  });
  /** Ticked, and typed when Others is ticked. */
  howChecked() {
    return !!this.draft()?.method.trim() && (!this.wayOther() || !!this.wayText().trim());
  }
  badPlace(value: string) {
    return this.red() && !this.bundle() && !value;
  }
  badRow(ok: unknown) {
    return this.red() && !ok;
  }
  badSend(ok: unknown) {
    return this.reached() && this.editable() && !ok;
  }
  hasOwner(id: string) {
    return !!this.owners()[this.ownerKey(id)];
  }
  readonly formLocked = computed(
    () =>
      this.busy() ||
      this.writing() ||
      this.uploading() ||
      this.conflict() ||
      this.requiresReload() ||
      !this.editable() ||
      !this.permission('Edit assessment'),
  );
  readonly failedUploads = computed(() => this.uploads().some((u) => u.state === 'failed'));
  readonly failedCount = computed(() => this.uploads().filter((u) => u.state === 'failed').length);
  readonly statuses: DamageAssessment['status'][] = ['draft', 'submitted', 'correction', 'validated'];
  readonly reviewChecks = computed(() => [
    this.phonedOnly() ? 'I called the barangay back and it confirmed this' : 'I opened every file',
    'I checked the families and the counts',
    'I checked the damage and the needs',
  ]);
  /** The report under review was given by phone or radio and has no file: there is nothing to open, so it is confirmed with a call. */
  readonly phonedOnly = computed(() => {
    const b = this.bundle();
    return !!b && !b.evidence.length && !!this.context()?.photo_optional_by_phone && notSeenYet(b.assessment.data);
  });
  isChoice(id: string) {
    return this.ownerChoices().some((o) => o.person_id === id);
  }
  /**
   * A selected person whose family is no longer selected: shown so they are not sent by mistake. Someone in no family read so far is not
   * one of them: the family is further on in the list, or gone (`goneLine`).
   */
  personLeft(id: string) {
    const d = this.draft(),
      home = this.families().filter((f) => f.people.some((p) => p.id === id));
    return !!d && home.length > 0 && !home.some((f) => d.family_ids.includes(f.id));
  }
  readonly savedLine = computed(() => {
    const b = this.bundle();
    // A new report whose first save got no answer: said until it is saved, also while the person types on.
    if (!b) return this.lost() ? 'Not saved yet' : '';
    if (!this.editable()) return '';
    if (this.dirty()) return 'Not saved yet';
    const at = b.assessment.updated_at;
    return 'Saved ' + (manilaDay(at) === this.serverClock.today() ? timeOfDay(at) : dateTime(at));
  });
  readonly categoryLabels = DAMAGE_LABELS;
  readonly statusLabels: Record<DamageAssessment['status'], string> = {
    draft: DAMAGE_STATUS.draft.label,
    submitted: DAMAGE_STATUS.submitted.label,
    correction: DAMAGE_STATUS.correction.label,
    validated: DAMAGE_STATUS.validated.label,
  };
  constructor() {
    effect(() => {
      this.actor();
      this.id();
      untracked(() => {
        this.clear();
        if (this.canView()) void this.load();
        else this.busy.set(false);
      });
    });
    effect(() => {
      this.figuresKey();
      untracked(() => void this.loadFigures(this.eventId()));
    });
    // Matrix G N26: what is typed on a saved report and not saved yet is kept for this tab, until it is saved or sent.
    effect(() => {
      const b = this.bundle(),
        d = this.draft(),
        me = this.access.current().id;
      if (!b) return;
      untracked(() => {
        if (d && this.editable() && this.permission('Edit assessment') && JSON.stringify(b.assessment.data) !== JSON.stringify(d))
          keepDamageDraft(me, b.assessment.id, b.assessment.version, d);
        else dropDamageDraft(me, b.assessment.id);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.figuresRun++;
      this.controller?.abort();
    });
  }
  permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Damage & needs', action);
  }
  link(view: string, id?: string) {
    return ['/sakuna/damage-and-needs', view, ...(id ? [id] : [])];
  }
  readonly when = dateTime;
  /** Why a validated report no longer counts and, while its disaster is still going on, what to do (a completed one takes no return). */
  reasons(list: string[]) {
    const next = this.eventEnded()
      ? []
      : this.canDecide()
        ? ['Return it for correction, so it can be checked and sent again.']
        : ['Someone who validates damage reports can return it for correction.'];
    return [...list.map((r) => NOT_COUNTED[r] ?? plainKey(r) + '.'), ...next].join(' ');
  }
  officeName(id: string) {
    return this.context()?.offices.find((o) => o.id === id)?.name ?? 'Office not in your list';
  }
  eventName(id: string) {
    return this.events().find((e) => e.id === id)?.name ?? 'Event not in the loaded list';
  }
  metadata(id: string) {
    return this.bundle()?.evidence.find((e) => e.id === id) ?? this.metadataCache()[id] ?? null;
  }
  needKey(index: number) {
    return this.needKeys[index] ?? String(index);
  }
  /** The Date and time the server refused; its box stays marked until it is changed. */
  private readonly refusedDate = signal<string | null>(null);
  /** The box holds a value the server would refuse (J22/J24), or just refused. */
  badBox(box: string) {
    if (box === 'observed' && this.refusedDate() && this.refusedDate() === this.draft()?.observed_at) return true;
    return this.valueProblems().some((p) => p.box === box);
  }
  /** The office that hands a listed need out (G-DATA-3). */
  readonly needOffice = needOffice;
  /** A listed need is counted in one unit, so the unit box is fixed once it matches (G-DATA-3). */
  fixedUnit(n: DamageNeed) {
    const unit = needUnit(n.description);
    return !!unit && unit === n.unit;
  }
  private clear() {
    this.epoch++;
    this.refs++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.events.set([]);
    this.states.set(new Map());
    this.eventMissing.set(false);
    this.notHere.set('');
    this.eventRows.set([]);
    this.done.set('');
    this.addingEvent.set(false);
    this.red.set(false);
    this.reached.set(false);
    this.setWaysFrom('');
    this.historyError.set('');
    this.referenceError.set('');
    this.needKeys = [];
    this.otherNeeds.set([]);
    this.openSent.set('');
    this.eventId.set('');
    this.officeId.set('');
    this.barangayId.set('');
    this.bundle.set(null);
    this.draft.set(null);
    this.latest.set(null);
    this.history.set([]);
    this.families.set([]);
    this.familyCursor.set(null);
    this.familiesRead.set(false);
    this.owners.set({});
    this.ownerChoices.set([]);
    this.ownersRead.set(false);
    this.openKinds.set([]);
    this.existing.set(null);
    this.metadataCache.set({});
    this.uploads.set([]);
    this.inspected.set([]);
    this.unavailableFiles.set([]);
    this.digestRefreshRequired.set(false);
    this.conflict.set(false);
    this.requiresReload.set(false);
    this.error.set('');
    this.notice.set('');
    this.commandSource.set('');
    this.reason.set('');
    this.clearChecks();
    this.busy.set(true);
    this.writing.set(false);
    this.uploading.set(false);
    this.referenceBusy.set(false);
    this.createKey = crypto.randomUUID();
    this.saveKey = crypto.randomUUID();
    this.lost.set(null);
    this.rotateCommands();
    this.typed.settled();
  }
  private denied(error: unknown) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.clear();
      this.busy.set(false);
      this.error.set(damageError(error));
      return true;
    }
    if (error instanceof ApiError && error.status === 404 && this.id()) {
      this.clear();
      this.busy.set(false);
      this.error.set('This assessment is not available. Go back to Damage & needs.');
      return true;
    }
    return false;
  }
  private clearChecks() {
    for (const m of this.models()) if (String(m.name).startsWith('review-check-')) m.control.setValue(false);
    this.checks.set([false, false, false]);
  }
  private rotateCommands() {
    this.submitKey = crypto.randomUUID();
    this.validateKey = crypto.randomUUID();
    this.correctionKey = crypto.randomUUID();
  }
  private apply(b: DamageBundle) {
    // A disaster still being typed in its card is not part of the report: saving the report doesn't save it.
    const notInReport = this.typed.carry(['disaster']);
    this.bundle.set(structuredClone(b));
    this.draft.set(structuredClone(b.assessment.data));
    this.setWaysFrom(b.assessment.data.method);
    this.red.set(false);
    this.eventId.set(b.assessment.event_id);
    this.officeId.set(b.assessment.office_id);
    this.barangayId.set(b.assessment.barangay_id);
    this.metadataCache.update((all) => ({ ...all, ...Object.fromEntries(b.evidence.map((e) => [e.id, e])) }));
    this.needKeys = b.assessment.data.needs.map(() => crypto.randomUUID());
    this.otherNeeds.set([]);
    this.latest.set(null);
    this.conflict.set(false);
    this.inspected.set([]);
    this.unavailableFiles.set([]);
    this.digestRefreshRequired.set(false);
    this.clearChecks();
    this.choice.set(b.assessment.status === 'submitted' ? 'validate' : '');
    this.commandSource.set('');
    this.reason.set('');
    this.createKey = crypto.randomUUID();
    this.saveKey = crypto.randomUUID();
    this.lost.set(null);
    this.rotateCommands();
    this.typed.settled();
    notInReport();
  }
  /** What was typed, back in the boxes over what is saved. */
  private putBack(typed: DamageContent) {
    this.draft.set(structuredClone(typed));
    this.setWaysFrom(typed.method);
    this.needKeys = typed.needs.map(() => crypto.randomUUID());
  }
  /** A failed read only hides the figures: the form does not need them. */
  private async loadFigures(event: string) {
    const run = ++this.figuresRun;
    if (event !== this.figuresFor) {
      this.figures.set(event ? damageFigures([]).map((f) => ({ ...f, value: '–' })) : []);
      this.eventRows.set([]);
    }
    this.figuresFor = event;
    if (!event) return;
    let figures: BannerFigure[] = [],
      rows: DamageAssessment[] | null = null;
    try {
      rows = await allDamageAssessments(this.api, event, this.controller?.signal);
      figures = damageFigures(rows);
    } catch {
      /* hidden */
    }
    if (run !== this.figuresRun) return;
    this.figures.set(figures);
    if (rows) this.eventRows.set(rows);
  }
  async load(barangay = '') {
    const epoch = this.epoch,
      signal = this.controller?.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      const [context, events, states] = await Promise.all([
        this.api.context(signal),
        allDamageEvents(this.api, signal),
        readDisasterStates(this.disasters, canReadDisasters(this.access.current()), signal),
      ]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.events.set(events);
      this.states.set(states);
      if (this.id()) {
        const b = await this.api.get(this.id()!, signal);
        if (epoch !== this.epoch) return;
        this.apply(b);
        this.restoreKept(b);
        await Promise.all([this.loadReferences(), this.loadHistory()]);
      } else {
        // Test matrix C1.2: + Assessment on Damage & needs passes the disaster chosen there. Matrix G N20: a disaster the
        // link names that isn't in the list is said, and none is picked in its place; with none named, the first one still
        // going on.
        const asked = this.route.snapshot.queryParamMap?.get('event') ?? '',
          askedEvent = events.find((e) => e.id === asked)?.id;
        this.eventMissing.set(!!asked && !askedEvent);
        const open = currentFirst(events, states).find((e) => !isEnded(states, e))?.id ?? '';
        this.eventId.set(this.eventId() || askedEvent || (asked ? '' : open));
        // Moving on saves a draft for this barangay, so it is picked by the person unless there is only one.
        const only = (list: { id: string }[]) => (list.length === 1 ? list[0].id : '');
        this.officeId.set(drrmOffice(context.offices)?.id ?? only(context.offices));
        // The + Assessment button in a barangay's panel names it, and so does "File … next" after sending one.
        const wanted = barangay || this.route.snapshot.queryParamMap?.get('barangay'),
          askedBarangay = context.barangays.find((b) => b.id === wanted)?.id;
        this.barangayId.set(askedBarangay ?? only(context.barangays));
        // FI-27: a new report starts at now and with the person filing it as Reported by; both can be changed.
        this.draft.set({
          ...emptyDamageContent(),
          observed_at: minuteOf(this.serverClock.now()),
          source: this.access.current().name ?? '',
        });
        await this.loadReferences();
      }
    } catch (error) {
      if (epoch !== this.epoch || (error as Error)?.name === 'AbortError') return;
      // Matrix G M7: a report outside the person's barangays, or gone, is "not here" with the way back.
      if (this.id() && error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        this.clear();
        this.busy.set(false);
        this.notHere.set(error.status === 404 ? 'gone' : 'outside');
      } else if (!this.denied(error)) this.error.set(damageError(error));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** N26: the typing kept for this saved version comes back after a reload, and says it is not saved yet. */
  private restoreKept(b: DamageBundle) {
    if (!['draft', 'correction'].includes(b.assessment.status) || !this.permission('Edit assessment')) return;
    const kept = keptDamageDraft(this.access.current().id, b.assessment.id, b.assessment.version);
    if (!kept || JSON.stringify(kept) === JSON.stringify(b.assessment.data)) return;
    this.putBack(kept);
    this.notice.set('What you typed before the page reloaded is back. It is not saved yet: press Next or Save draft to keep it.');
  }
  eventAdded(event: DamageEvent) {
    this.events.update((all) => (all.some((e) => e.id === event.id) ? all : [...all, event]));
    this.addingEvent.set(false);
    if (!this.bundle()) this.selectEvent(event.id);
  }
  selectEvent(id: string) {
    this.eventId.set(id);
    this.existing.set(null);
    this.error.set('');
    this.createKey = crypto.randomUUID();
  }
  /** The ticks from a saved answer. Text that is not one of the ways (an older, typed answer) goes under Others. */
  private setWaysFrom(method: string) {
    if (method && method === this.joinWays()) return;
    const words = method.split(JOIN).filter((w) => w.trim());
    this.ways.set(WAYS.filter((w) => words.includes(w)));
    this.wayText.set(words.filter((w) => !WAYS.includes(w)).join(JOIN));
    this.wayOther.set(!!this.wayText());
  }
  private joinWays() {
    const text = this.wayOther() ? this.wayText().trim() : '';
    return [...this.ways(), ...(text ? [text] : [])].join(JOIN);
  }
  setWay(way: string, on: boolean) {
    this.ways.update((all) => WAYS.filter((w) => (w === way ? on : all.includes(w))));
    this.set('method', this.joinWays());
  }
  setOther(on: boolean) {
    this.wayOther.set(on);
    if (!on) this.wayText.set('');
    this.set('method', this.joinWays());
  }
  setWayText(text: string) {
    this.wayText.set(text);
    this.set('method', this.joinWays());
  }
  stepShown(label: string) {
    this.step.set(label);
    if (label === LAST) this.reached.set(true);
  }
  showStep(label: string) {
    this.parts()?.show(label);
  }
  async changeIdentityContext(kind: 'office' | 'barangay', id: string) {
    if (this.bundle()) return;
    if (kind === 'office') this.officeId.set(id);
    else this.barangayId.set(id);
    const cleared = !!this.draft()?.family_ids.length;
    this.set('family_ids', []);
    this.set('person_ids', []);
    this.owners.set({});
    this.ownerChoices.set([]);
    this.ownersRead.set(false);
    this.existing.set(null);
    this.families.set([]);
    this.familyCursor.set(null);
    this.familiesRead.set(false);
    this.createKey = crypto.randomUUID();
    // Said once, only when something was cleared; moving to another step clears it.
    this.notice.set(cleared ? 'The selected families were cleared because the ' + kind + ' changed.' : '');
    await this.loadReferences();
  }
  async loadReferences(more = false) {
    if (!this.officeId() || !this.barangayId()) return;
    const sequence = ++this.refs,
      epoch = this.epoch,
      office = this.officeId(),
      barangay = this.barangayId();
    this.referenceBusy.set(true);
    this.referenceError.set('');
    if (!more) this.ownersRead.set(false);
    // Beside the families, not after them: when those can't be read, the people who follow up still have their names.
    const names = more ? null : this.loadOwners(epoch, sequence, office, barangay);
    try {
      const page = await this.api.families(
        barangay,
        office,
        more ? (this.familyCursor() ?? undefined) : undefined,
        this.controller?.signal,
      );
      if (epoch !== this.epoch || sequence !== this.refs) return;
      this.families.set(more ? [...this.families(), ...page.items] : page.items);
      this.familyCursor.set(page.next_cursor);
      this.familiesRead.set(true);
    } catch (e) {
      if (epoch === this.epoch && sequence === this.refs && !this.denied(e)) this.referenceError.set(damageError(e));
    } finally {
      await names;
      if (epoch === this.epoch && sequence === this.refs) this.referenceBusy.set(false);
    }
    // Not waited for: the form can be used meanwhile.
    if (!more && epoch === this.epoch && sequence === this.refs) this.looking = this.findChosen();
  }
  /** The families list being read on for a chosen family. */
  private looking: Promise<void> = Promise.resolve();
  /** DMG-3: reads the families on until every chosen one is found, or to the end of the list. */
  private async findChosen() {
    const epoch = this.epoch;
    let mine = this.refs;
    for (let page = 0; page < 60 && this.familyCursor() && this.editable() && !this.referenceError(); page++) {
      // Another barangay, a reload or another report started its own read.
      if (epoch !== this.epoch || mine !== this.refs) return;
      if (this.draft()?.family_ids.every((id) => this.families().some((f) => f.id === id)) ?? true) return;
      mine++;
      await this.loadReferences(true);
    }
  }
  /** Takes them out. Everyone then in no chosen family goes too: the server refuses those as well, so the report can be saved again. */
  dropGone() {
    const gone = this.gone().families,
      d = this.draft();
    if (!d || this.formLocked()) return;
    const kept = this.families().filter((f) => d.family_ids.includes(f.id));
    this.set(
      'person_ids',
      d.person_ids.filter((id) => kept.some((f) => f.people.some((p) => p.id === id))),
    );
    this.set(
      'family_ids',
      d.family_ids.filter((id) => !gone.includes(id)),
    );
  }
  /**
   * The server doesn't say which part of the report it refused. A chosen family may have moved since the list was read, so the list is
   * read again; if one is gone, its own line says what to do and the general one goes.
   */
  private async refusedForGone(e: unknown) {
    if (!(e instanceof ApiError) || e.code !== 'INVALID_DAMAGE_CONTENT' || damageDateRefused(e)) return;
    if (!this.draft()?.family_ids.length && !this.draft()?.person_ids.length) return;
    const epoch = this.epoch;
    await this.loadReferences();
    await this.looking;
    if (epoch !== this.epoch || !this.goneLine()) return;
    this.error.set('');
    this.red.set(true);
  }
  /** The people to pick from. Without the list (an older server) the signed-in person and the saved names still work. */
  private async loadOwners(epoch: number, sequence: number, office: string, barangay: string) {
    const current = () => epoch === this.epoch && sequence === this.refs;
    const key = (id: string) => office + '|' + barangay + '|' + id;
    const put = (list: DamageOwner[]) => {
      this.owners.update((all) => ({ ...all, ...Object.fromEntries(list.map((o) => [key(o.person_id), o])) }));
      this.ownerChoices.update((old) =>
        [...old.filter((o) => !list.some((n) => n.person_id === o.person_id)), ...list].sort((a, b) => a.name.localeCompare(b.name)),
      );
    };
    this.ownerChoices.set([]);
    // No answer, or told to wait (429): neither says that somebody is no longer here.
    const later = (e: unknown) => noAnswer(e) || (e instanceof ApiError && e.status === 429);
    let lost = false;
    try {
      const { items } = await this.api.ownerList(office, barangay, this.controller?.signal);
      if (current()) put(items);
    } catch (e) {
      lost = later(e); /* looked up one by one below */
    }
    const needed = new Set([this.context()?.person_id ?? '', ...(this.draft()?.needs.map((n) => n.owner_person_id) ?? [])]);
    for (const id of needed) {
      if (!id || !current() || this.owners()[key(id)]) continue;
      try {
        const owner = await this.api.owner(id, office, barangay, this.controller?.signal);
        if (current()) put([owner]);
      } catch (e) {
        if (later(e)) lost = true; /* otherwise not someone who can follow up here: left out of the list */
      }
    }
    if (current()) this.ownersRead.set(!lost);
  }
  private knownOwner(id: string): DamageOwner | undefined {
    return this.owners()[this.ownerKey(id)] ?? Object.values(this.owners()).find((o) => o.person_id === id);
  }
  ownerKey(id: string) {
    return this.officeId() + '|' + this.barangayId() + '|' + id;
  }
  ownerName(id: string) {
    return this.knownOwner(id)?.name ?? 'Name not available';
  }
  personName(id: string) {
    return (
      this.families()
        .flatMap((f) => f.people)
        .find((p) => p.id === id)?.name ?? 'Not in the loaded list'
    );
  }
  set<K extends keyof DamageContent>(key: K, value: DamageContent[K]) {
    this.draft.update((d) => (d ? { ...d, [key]: value } : d));
    // What was wrong is being changed: the old message goes.
    if (!this.conflict()) this.error.set('');
    if (['family_ids', 'person_ids', 'families', 'people'].includes(key)) {
      for (const m of this.models()) if (String(m.name) === 'coverage') m.control.setValue(false);
      this.draft.update((d) => (d ? { ...d, complete_coverage: false } : d));
    }
    this.clearChecks();
    this.saveKey = crypto.randomUUID();
    this.createKey = crypto.randomUUID();
    this.rotateCommands();
  }
  setTime(value: string) {
    this.set('observed_at', reliefTimeFromPHT(value) || null);
  }
  selectFamily(id: string, selected: boolean) {
    const d = this.draft();
    if (d) this.set('family_ids', selected ? [...new Set([...d.family_ids, id])] : d.family_ids.filter((old) => old !== id));
  }
  selectPerson(id: string, selected: boolean) {
    const d = this.draft();
    if (d) this.set('person_ids', selected ? [...new Set([...d.person_ids, id])] : d.person_ids.filter((old) => old !== id));
  }
  category(index: number, key: 'estimate_php' | 'description' | 'source', value: string) {
    const d = this.draft();
    if (d)
      this.set(
        'categories',
        d.categories.map((c, i) =>
          i === index ? { ...c, [key]: key === 'estimate_php' ? (value.trim() === '' ? null : value) : value } : c,
        ),
      );
  }
  addDamage(kind: DamageKind) {
    this.red.set(false);
    this.openKinds.update((all) => [...all, kind]);
  }
  removeDamage(index: number) {
    const d = this.draft(),
      kind = d?.categories[index]?.kind;
    if (!d || !kind) return;
    this.openKinds.update((all) => all.filter((k) => k !== kind));
    if (damageFilled(d.categories[index]))
      this.set(
        'categories',
        d.categories.map((c, i) => (i === index ? { kind, estimate_php: null, description: '', source: '' } : c)),
      );
  }
  addNeed() {
    const d = this.draft();
    if (!d) return;
    // The person filling in the form follows up, until they choose someone else.
    const me = this.context()?.person_id ?? '',
      owner = this.owners()[this.ownerKey(me)] ? me : '';
    this.needKeys.push(crypto.randomUUID());
    this.red.set(false);
    this.set('needs', [
      ...d.needs,
      { description: '', quantity: null, unit: 'units', owner_person_id: owner, proposed_resource_ref: null },
    ]);
  }
  need<K extends keyof DamageNeed>(index: number, key: K, value: DamageNeed[K]) {
    const d = this.draft();
    if (d)
      this.set(
        'needs',
        d.needs.map((n, i) => (i === index ? { ...n, [key]: value } : n)),
      );
  }
  /** Others was picked, or the saved need was typed and is not one of the listed ones. */
  needOther(index: number, n: DamageNeed) {
    return this.otherNeeds().includes(this.needKey(index)) || (!!n.description && !COMMON_NEEDS.includes(n.description));
  }
  pickNeed(index: number, value: string) {
    const key = this.needKey(index);
    this.otherNeeds.update((all) => [...all.filter((k) => k !== key), ...(value === OTHERS ? [key] : [])]);
    this.need(index, 'description', value === OTHERS ? '' : value);
    // G-DATA-3: a listed need takes its one unit, so every barangay's figure adds up on the Summary.
    const unit = needUnit(value);
    if (unit) this.need(index, 'unit', unit);
  }
  typeNeed(index: number, value: string) {
    const key = this.needKey(index);
    this.otherNeeds.update((all) => (all.includes(key) ? all : [...all, key]));
    this.need(index, 'description', value);
  }
  removeNeed(index: number) {
    this.needKeys.splice(index, 1);
    const d = this.draft();
    if (d)
      this.set(
        'needs',
        d.needs.filter((_, i) => i !== index),
      );
  }
  /** Something isn't saved yet, or may not be (`lost`). */
  dirty() {
    const b = this.bundle();
    return !!b && (!!this.lost() || JSON.stringify(b.assessment.data) !== JSON.stringify(this.draft()));
  }
  private actualWriter() {
    return !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs();
  }
  private canWrite(action: string) {
    if (!this.permission(action) || this.busy() || this.writing() || this.uploading() || this.conflict() || this.requiresReload()) {
      this.error.set(
        'This cannot be saved right now. Someone may have saved a newer version, or your access changed. Your changes are still here.',
      );
      return false;
    }
    return true;
  }
  /** The step whose required boxes stop a save, before the server is asked. Those boxes turn red. */
  private problem(d: DamageContent): string {
    if (!this.bundle() && (!this.eventId() || !this.officeId() || !this.barangayId())) return PLACE;
    // Matrix G J22/J24: a value the server would refuse keeps the person on its step, said in words that name the box.
    const bad = this.editable() ? damageValueProblems(d, this.serverClock.now(), this.eventOfReport()) : [];
    if (bad.some((p) => p.step === 'place')) return PLACE;
    if (
      bad.length ||
      d.categories.some((row) => row.estimate_php !== null && (!row.description.trim() || !row.source.trim())) ||
      d.needs.some((n) => !n.description.trim() || !this.hasOwner(n.owner_person_id))
    )
      return DAMAGE;
    return '';
  }
  /** Moving to another step saves the draft. Going forward waits for it; going back never does. */
  readonly leaveStep = async (forward: boolean): Promise<boolean> => {
    this.notice.set('');
    if (!this.conflict()) this.error.set('');
    if (this.uploading()) {
      if (forward) this.error.set('Wait until the files are uploaded.');
      return false;
    }
    if (this.formLocked() || !this.actualWriter() || (this.bundle() && !this.dirty())) return true;
    if (!this.bundle() && !forward) return true;
    // Going back never asks for anything: a step that is not ready yet is saved when the person goes forward.
    if (!forward && (this.problem(this.draft()!) || this.goneLine())) return true;
    const saved = await this.save(true);
    // Said on the way back too when the signal is gone: what was typed isn't saved, though nothing is wrong with it.
    if (!saved && !forward && !this.conflict() && !this.lost()) this.error.set('');
    return saved;
  };
  /** Writes the address without opening a page. The page's place in the browser's history stays, so Back still counts right. */
  private setAddress(link: string[]) {
    this.placed = link.join('/');
    this.location.replaceState(this.placed, '', this.location.getState());
  }
  private placed = '';
  /** The address written above is this page, though the router doesn't know it (`leaveTyped`). */
  here(url: string) {
    return !!this.placed && url === this.placed;
  }
  /**
   * Starts another assessment while one made on this page is still open (the address already says "capture"), on `barangay`
   * when the button names one. 25 Dec 2026: "File Bacolod next" only changed the address, so the report just sent stayed.
   */
  startNew(barangay = '') {
    if (this.view !== 'capture' || this.id() || !this.bundle()) return;
    const keep = this.eventId();
    this.setAddress(this.link('capture'));
    this.clear();
    this.eventId.set(keep);
    // The disaster kept from the report before is the page's own, not something typed: leaving the empty form asks nothing.
    this.typed.settled();
    void this.load(barangay);
  }
  /** Reads the saved record again, so the next action works on what the server has now. False keeps the Reload button. */
  private async refresh(id: string, epoch: number): Promise<boolean> {
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return false;
      this.apply(b);
      this.requiresReload.set(false);
      return true;
    } catch (e) {
      if (epoch === this.epoch) this.denied(e);
      return false;
    }
  }
  /** `quiet`: saved by moving to another step, so there is no pop-up; the line under the form says it. */
  async save(quiet = false): Promise<boolean> {
    if (!this.actualWriter() || !this.canWrite('Edit assessment') || !this.draft()) return false;
    if (!this.editable()) {
      this.error.set('This assessment was already sent, so it is locked. A municipal reviewer can return it for correction.');
      return false;
    }
    if (this.id() && !this.bundle()) {
      this.error.set('This assessment is not available. Go back to Damage & needs.');
      return false;
    }
    const data = structuredClone(this.draft()!);
    data.categories = data.categories.map((c) => ({ ...c, estimate_php: c.estimate_php?.trim() || null }));
    data.needs = data.needs.map((n) => ({ ...n, quantity: n.quantity?.trim() || null }));
    const problem = this.problem(data);
    if (problem) {
      this.red.set(true);
      this.showStep(problem);
      return false;
    }
    // DMG-3: the server would refuse it. The line about the family, on every step, has the way out.
    if (this.goneLine()) {
      this.red.set(true);
      return false;
    }
    const epoch = this.epoch,
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId(),
      place = [event, office, barangay].join('|'),
      typed = JSON.stringify(data),
      before = this.lost()?.place === place ? this.lost() : null;
    let b = this.bundle();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission('Edit assessment') &&
      this.bundle() === b;
    this.writing.set(true);
    this.error.set('');
    try {
      let result = before && (await this.sendAgain(before, dispatchGuard, epoch));
      if (epoch !== this.epoch) return false;
      if (result && before && before.data !== typed) {
        // It is saved now, and what was typed since goes on top of it; never on top of what a colleague changed in that new draft.
        const theirs = !b && result.assessment.version > 1;
        this.apply(result);
        if (!b && !this.id()) this.setAddress(this.link('capture', result.assessment.id));
        this.putBack(data);
        if (theirs) throw new ApiError(409, 'VERSION_CONFLICT', '');
        b = this.bundle();
        result = null;
      }
      if (!result) {
        const at = b?.assessment,
          key = at ? this.saveKey : this.createKey,
          send = (guard: () => boolean) =>
            at
              ? this.api.save(at.id, { client_uuid: key, expected_version: at.version, data }, guard)
              : this.api.create({ client_uuid: key, event_id: event, barangay_id: barangay, office_id: office, data }, guard);
        result = await this.sendSave({ place, data: typed, send }, dispatchGuard, epoch);
      }
      if (epoch !== this.epoch) return false;
      this.apply(result);
      this.requiresReload.set(true);
      // The address names the new draft, so reloading the page opens it again instead of an empty form.
      if (!b && !this.id()) this.setAddress(this.link('capture', result.assessment.id));
      if (!quiet) this.toasts.success('Damage assessment saved.');
      const fresh = await this.refresh(result.assessment.id, epoch);
      if (epoch !== this.epoch) return false;
      await this.loadHistory();
      return fresh;
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(
          noAnswer(e) ? noAnswerLine(e, 'this report isn’t saved yet. ' + KEPT, 'try again.') : damageError(e, damageFieldLabels(data)),
        );
        this.refusedDate.set(damageDateRefused(e) ? data.observed_at : null);
        if (e instanceof ApiError && e.code === 'ASSESSMENT_ALREADY_EXISTS') await this.findExisting(epoch, event, barangay);
        else if (damageVersionClash(e)) this.conflict.set(true);
        else await this.refusedForGone(e);
      }
      return false;
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /** Sends a save, and remembers it as it was while no clear answer came. */
  private async sendSave(one: SentSave, guard: () => boolean, epoch: number): Promise<DamageBundle> {
    try {
      const saved = await one.send(guard);
      if (epoch === this.epoch) this.lost.set(null);
      return saved;
    } catch (e) {
      if (epoch === this.epoch) this.lost.set(noAnswer(e) ? one : null);
      throw e;
    }
  }
  /** Sends the lost save again. Null when it is refused for good: then it never was saved, and what is typed now goes on its own. */
  private async sendAgain(one: SentSave, guard: () => boolean, epoch: number): Promise<DamageBundle | null> {
    try {
      return await this.sendSave(one, guard, epoch);
    } catch (e) {
      // Told to wait (429) says nothing about the first time.
      if (!noAnswer(e) && !(e instanceof ApiError && e.status === 429)) return null;
      if (epoch === this.epoch) this.lost.set(one);
      throw e;
    }
  }
  private async findExisting(epoch: number, event: string, barangay: string) {
    try {
      const page = await this.api.list(event, undefined, this.controller?.signal);
      if (epoch === this.epoch) this.existing.set(page.items.find((r) => r.barangay_id === barangay)?.id ?? null);
    } catch {
      /* the message already says what to do */
    }
  }
  async command(kind: 'submit' | 'validate' | 'correction') {
    if (kind === 'submit' && this.goneLine()) {
      this.red.set(true);
      return;
    }
    if (kind === 'submit' && this.bundle() && this.dirty() && !(await this.save(true))) return;
    const b = this.bundle();
    if (
      !b ||
      (kind !== 'correction' && !this.actualWriter()) ||
      !this.canWrite(kind === 'submit' ? 'Submit assessment' : 'Validate assessment')
    )
      return;
    if (kind !== 'submit' && !this.municipal()) {
      this.error.set('Only municipal reviewers can do this.');
      return;
    }
    if (this.dirty()) {
      this.error.set('Save your changes first.');
      return;
    }
    // Sending carries the assessment's own source; a decision needs the reviewer's note.
    // G-DATA-5: a return with no review note carries what is to be corrected as its note.
    const source =
      this.commandSource().trim() ||
      (kind === 'submit' ? b.assessment.data.source.trim() : kind === 'correction' ? this.reason().trim() : '');
    if (!source) {
      this.error.set(kind === 'submit' ? 'Fill in Reported by before you send it.' : 'Write a review note first.');
      return;
    }
    if (kind === 'validate' && this.familyChanged()) {
      this.error.set('The record of a chosen family changed after this was sent, so it can’t be validated. Return it for correction.');
      return;
    }
    if (kind === 'validate' && (!this.allInspected() || this.checks().some((c) => !c))) {
      this.error.set('Open every attached file and tick the three boxes first.');
      return;
    }
    if (kind === 'correction' && !this.reason().trim()) {
      this.error.set('Say what needs to be corrected.');
      return;
    }
    const epoch = this.epoch,
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId(),
      sender = this.lastSent(),
      senderName = sender ? (this.knownOwner(sender.acting_person_id)?.name ?? '') : '',
      place = barangayName(b.assessment.barangay),
      gap = kind === 'correction' ? this.leavesTotals() : '';
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission(kind === 'submit' ? 'Submit assessment' : 'Validate assessment') &&
      this.bundle() === b &&
      (kind !== 'validate' || (this.municipal() && this.allInspected() && !this.checks().some((c) => !c)));
    this.writing.set(true);
    this.error.set('');
    try {
      const result = await this.api.command(
        b.assessment.id,
        kind,
        {
          client_uuid: kind === 'submit' ? this.submitKey : kind === 'validate' ? this.validateKey : this.correctionKey,
          expected_version: b.assessment.version,
          source,
          ...(kind === 'correction' ? { reason: this.reason() } : {}),
          ...(kind === 'validate' ? { evidence_attested: true, evidence_digest: b.evidence_digest } : {}),
        },
        kind !== 'correction' ? dispatchGuard : undefined,
      );
      if (epoch !== this.epoch) return;
      this.apply(result);
      this.requiresReload.set(true);
      this.toasts.success(
        kind === 'submit'
          ? 'Damage assessment sent. Someone else checks it next.'
          : kind === 'validate'
            ? 'Damage assessment validated. It counts in the municipal summary now.'
            : 'Damage assessment returned. The sender can fix it and send it again.',
      );
      await this.refresh(result.assessment.id, epoch);
      if (epoch !== this.epoch) return;
      // G-DATA-1: the message names who fixes a returned report.
      this.notice.set(
        kind === 'submit'
          ? 'Sent. Someone else checks it next, and it can’t be changed until then.'
          : kind === 'validate'
            ? 'Validated. It now counts in the municipal summary.'
            : [
                senderName
                  ? `Returned for correction. ${senderName}, who sent it, or other staff who edit damage reports for ${place} can fix it and send it again.`
                  : `Returned for correction. Staff who edit damage reports for ${place}, such as the one who sent it, can fix it and send it again.`,
                gap,
              ]
                .filter(Boolean)
                .join(' '),
      );
      this.done.set(kind);
      await this.loadHistory();
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) {
        this.error.set(noAnswer(e) ? this.unclear(kind, e) : damageError(e));
        if (damageVersionClash(e)) this.conflict.set(true);
        else if (kind === 'submit') await this.refusedForGone(e);
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  /** RG4g (25 Dec 2026): no clear answer came, so it may be done already; the same button sends the very same thing again. */
  private unclear(kind: 'submit' | 'validate' | 'correction', e: unknown): string {
    const [done, button, once] = {
      submit: ['sent. The report itself is saved.', 'Send for municipal review', 'it is never sent twice.'],
      validate: ['validated. ' + KEPT, 'Validate the assessment', 'it is recorded only once.'],
      correction: ['returned. ' + KEPT, 'Return for correction', 'it is recorded only once.'],
    }[kind];
    return noAnswerLine(e, 'it isn’t clear whether the report was ' + done, `press ${button} again: ${once}`);
  }
  async reload() {
    if (this.busy() || this.writing() || this.uploading()) return;
    const id = this.bundle()?.assessment.id ?? this.id();
    if (!id) {
      await this.load();
      return;
    }
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.apply(b);
      this.requiresReload.set(false);
      this.error.set('');
      this.notice.set('The saved assessment is loaded.');
      await Promise.all([this.loadReferences(), this.loadHistory()]);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    const id = this.bundle()?.assessment.id ?? this.id();
    if (!id || this.busy() || this.writing() || this.uploading()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const b = await this.api.get(id, this.controller?.signal);
      if (epoch === this.epoch) this.latest.set(b);
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async discard() {
    const b = this.latest();
    if (!b) return;
    this.apply(b);
    this.requiresReload.set(false);
    this.error.set('');
    this.notice.set('The latest saved version is loaded. Your changes were removed.');
    await Promise.all([this.loadReferences(), this.loadHistory()]);
  }
  /** Read whole, since every saved draft is an entry: the first page alone can miss when it was started. */
  async loadHistory() {
    const b = this.bundle();
    if (!b || b.assessment.status === 'draft') return;
    const epoch = this.epoch,
      rows: DamageHistory[] = [];
    try {
      let cursor: string | null = null;
      do {
        const page: DamagePage<DamageHistory> = await this.api.history(b.assessment.id, cursor ?? undefined, this.controller?.signal);
        if (epoch !== this.epoch) return;
        rows.push(...page.items);
        cursor = page.next_cursor;
      } while (cursor);
      this.history.set(rows);
      this.historyError.set('');
    } catch (e) {
      if (epoch === this.epoch && !this.denied(e)) this.historyError.set(damageError(e));
    }
  }
  check(index: number, value: boolean) {
    this.checks.update((rows) => rows.map((old, i) => (i === index ? value : old)));
    this.validateKey = crypto.randomUUID();
  }
  setCommandSource(value: string) {
    this.commandSource.set(value);
    this.rotateCommands();
  }
  setReason(value: string) {
    this.reason.set(value);
    this.correctionKey = crypto.randomUUID();
  }
  /**
   * Return for correction, with what is to be corrected filled in: a chosen family whose record changed, a file that can't be opened
   * (DMG-2) and the counts that don't fit (G-DATA-5).
   */
  chooseReturn() {
    this.choice.set('correction');
    const what = [
      ...(this.familyChanged()
        ? ['The record of a family chosen in this report changed after it was sent. Check the chosen families and people.']
        : []),
      ...(this.fileGone() ? ['An attached file can’t be opened. Attach it again.'] : []),
      ...this.reviewWarnings(),
    ];
    if (!this.reason().trim() && what.length) this.setReason(what.join(' '));
  }
  originalInspected(e: { id: string; sha256: string }) {
    this.error.set('');
    const current = this.bundle()?.evidence.find((file) => file.id === e.id);
    if (!current || current.sha256 !== e.sha256) return;
    this.unavailableFiles.update((ids) => ids.filter((id) => id !== e.id));
    this.inspected.update((ids) => [...new Set([...ids, e.id])]);
    if (!current.available) {
      this.digestRefreshRequired.set(true);
      this.notice.set('The file is back. Reload the assessment before you validate it.');
    }
  }
  originalFailed(error: unknown, id: string) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      this.denied(error);
      return;
    }
    if (error instanceof ApiError && [404, 409].includes(error.status)) {
      this.unavailableFiles.update((ids) => [...new Set([...ids, id])]);
      this.inspected.update((ids) => ids.filter((old) => old !== id));
      this.clearChecks();
    }
    // The Review page's file row says it already.
    if (this.view !== 'review') this.error.set(damageError(error));
  }
  async chooseFiles(event: Event) {
    const input = event.target as HTMLInputElement,
      files = Array.from(input.files ?? []);
    input.value = '';
    // Sakuna review (23 Dec 2026): a file chosen while the last step is still saving was refused as "a newer
    // version" and dropped; like a dropped file, it waits until the form is free (the box is dimmed meanwhile).
    if (!this.formLocked()) await this.addFiles(files);
  }
  dragOver(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(!this.formLocked());
  }
  async dropFiles(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    if (!this.formLocked()) await this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }
  private async addFiles(files: File[]) {
    if (!files.length) return;
    this.uploads.update((rows) => [
      ...rows,
      ...files.map((file) => {
        // The file window only offers these kinds; a dropped file can be anything.
        const message =
          file.type && !FILE_TYPES.includes(file.type)
            ? 'Use a photo (JPEG, PNG, WebP) or a PDF.'
            : file.size > 10 * 1024 * 1024
              ? 'This file is over 10 MB.'
              : '';
        return { id: crypto.randomUUID(), file, state: message ? ('refused' as const) : ('pending' as const), message };
      }),
    ]);
    const epoch = this.epoch;
    await this.uploadPending();
    // A file belongs to the assessment once the draft is saved, so it is saved right away.
    if (epoch === this.epoch && this.dirty() && !this.formLocked()) await this.save(true);
  }
  /** I45: Try again for one failed file (or every failed one), then save it into the report as a new file is. */
  async retryUpload(id?: string) {
    const epoch = this.epoch;
    await this.uploadPending(id);
    if (epoch === this.epoch && this.dirty() && !this.formLocked()) await this.save(true);
  }
  async uploadPending(only?: string) {
    if (!this.actualWriter() || !this.canWrite('Edit assessment') || !this.editable() || !this.draft()) return;
    const epoch = this.epoch,
      actor = this.actor(),
      event = this.eventId(),
      office = this.officeId(),
      barangay = this.barangayId(),
      b = this.bundle();
    const dispatchGuard = () =>
      epoch === this.epoch &&
      actor === this.actor() &&
      event === this.eventId() &&
      office === this.officeId() &&
      barangay === this.barangayId() &&
      this.actualWriter() &&
      this.permission('Edit assessment') &&
      this.bundle() === b;
    this.uploading.set(true);
    try {
      for (const job of this.uploads().filter((row) => (row.state === 'pending' || row.state === 'failed') && (!only || row.id === only))) {
        try {
          if (this.draft()!.evidence_ids.length >= 10) throw new Error('An assessment can have 10 files at most.');
          const localHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await job.file.arrayBuffer())))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (!dispatchGuard()) return;
          const duplicate = this.draft()!.evidence_ids.find((id) => this.metadataCache()[id]?.sha256 === localHash);
          if (duplicate) {
            this.uploads.update((rows) =>
              rows.map((row) =>
                row.id === job.id
                  ? {
                      ...row,
                      state: 'uploaded',
                      fileId: duplicate,
                      message: 'This file is already attached.',
                    }
                  : row,
              ),
            );
            continue;
          }
          const uploaded = await this.api.upload(job.file, dispatchGuard);
          if (uploaded.sha256 !== localHash) throw new Error('The file did not arrive complete, so it was not attached. Try again.');
          if (epoch !== this.epoch) return;
          this.metadataCache.update((all) => ({ ...all, [uploaded.id]: uploaded }));
          this.set('evidence_ids', [...this.draft()!.evidence_ids, uploaded.id]);
          this.uploads.update((rows) =>
            rows.map((row) =>
              row.id === job.id
                ? {
                    ...row,
                    state: 'uploaded',
                    fileId: uploaded.id,
                    message: '',
                  }
                : row,
            ),
          );
        } catch (e) {
          if (epoch !== this.epoch) return;
          if (e instanceof ApiError && [401, 403].includes(e.status)) {
            this.denied(e);
            return;
          }
          // I45: plain words, never "Network error"; the row offers Try again for that file.
          const message =
            e instanceof ApiError
              ? e.code === 'NETWORK'
                ? 'Couldn’t upload: no connection. Try again once you are back online.'
                : damageError(e)
              : e instanceof Error
                ? e.message
                : damageError(e);
          this.uploads.update((rows) => rows.map((row) => (row.id === job.id ? { ...row, state: 'failed', message } : row)));
        }
      }
    } finally {
      if (epoch === this.epoch) this.uploading.set(false);
    }
  }
  removeEvidence(id: string) {
    const d = this.draft();
    if (d)
      this.set(
        'evidence_ids',
        d.evidence_ids.filter((old) => old !== id),
      );
  }
}
