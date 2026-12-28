import { plainKey } from '../../core/plain-words';
import { DidNote } from '../../core/did-note';
import {
  ONLY_APPROVER_NOTE,
  OPENING_PLANS,
  hasOpening,
  openingPlanFor,
  openingPlanNote,
  openingPlanProblem,
  readinessStateLabel,
  readinessActionLabel,
  centreAttentionText,
  readinessReasonLabel,
} from '../../core/centre-readiness-copy';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injectable,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ApiError, describeError, noSuchRecord } from '../../core/api-client';
import {
  CentreReadinessApi,
  basisNow,
  isReadinessPhysicalExecution,
  keepsApproval,
  sentByThisPerson,
  sentChanged,
  RPhysicalExecution,
  RView,
  RMaterial,
  RCentre,
  RHistory,
  RReceipt,
  ROutcome,
  RDeclaration,
} from '../../core/centre-readiness-api';
import { dateTime, fromManilaInput, manilaInput } from '../../core/dates';
import { askSaved } from '../../core/check-save';
import { noAnswer } from '../../core/lost-answer';
import { plural } from '../../core/overview';
import { typedWork } from '../../core/typed-work';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { revealRefusals } from '../reveal-alert';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { TabKeys } from '../tab-keys';
import { WhoDoes } from '../who-does';

type Step = 'declaration' | 'opening' | 'review' | 'decision' | 'history';
type Fact = 'unknown' | 'yes' | 'no';
interface Draft {
  source: string;
  source_revision: string;
  evidence: string[];
  effective: string;
  expires: string;
  centre_limit: string;
  ready: Fact;
  rooms: { room_id: string; limit: string; ready: Fact; accessible: Fact; medical: Fact; assisted: Fact }[];
  intent: 'establish' | 'preserve' | 'reconcile';
  opening_source: string;
  remaining_present: string;
  remaining_reserved: string;
  basis_reviewed: boolean;
  non_overlap: boolean;
}
interface Pending {
  namespace: 'S05-READINESS-1';
  uuid: string;
  centre: string;
  kind: 'material' | 'submit' | 'decision';
  actor: string;
}
/**
 * The save this tab could not confirm yet. One for all its readiness pages: a refusal that comes after its page was closed
 * also frees the center that is open by then (check of round 3, 25 Dec 2026: that page kept its own copy of the lock).
 */
@Injectable({ providedIn: 'root' })
class UnconfirmedSave {
  readonly mark = signal<Pending | null>(null);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blank = (): Draft => ({
  source: '',
  source_revision: '',
  evidence: [],
  effective: '',
  expires: '',
  centre_limit: '',
  ready: 'unknown',
  rooms: [],
  intent: 'establish',
  opening_source: '',
  remaining_present: '',
  remaining_reserved: '',
  basis_reviewed: false,
  non_overlap: false,
});
/** The most people one box takes: a slip like 5000000 is stopped before it is saved. */
export const READINESS_PEOPLE_MAX = 100_000;
/** A count of people as typed; blank is not known. The line it refuses with names the box (edge matrix J10, 25 Dec 2026). */
export function readinessNumber(s: string, label = 'This number'): number | null {
  if (s === '') return null;
  if (!/^(0|[1-9]\d*)$/.test(s) || !Number.isSafeInteger(Number(s)))
    throw Error(label + ': enter a whole number, 0 or more, or leave it blank if it isn’t known.');
  return Number(s);
}
/** A typed Applies from or until time, always Manila time whatever the browser's zone, as the ISO instant the API takes. */
export function localReadinessDate(s: string): string {
  const iso = fromManilaInput(s);
  if (!iso) throw Error('Enter a full date and time in Applies from, and in Applies until if you know it.');
  return iso;
}
/**
 * What the center can take now. `present` is the people on record there (null when the person can't read it): an
 * unavailable readiness stops new arrivals, it never means no one is there (E2E 10 Dec 2026: "No arrivals at this
 * center yet" was shown with one person present).
 */
export function readinessExecutionCopy(value: RPhysicalExecution, present: number | null = null): string {
  // Flow 06 final run (11 Dec 2026): "Transfers and checkout unavailable" was shown though both work once readiness is
  // approved (the server's `arrival_only` names the readiness rule, not what can be recorded).
  if (value === 'arrival_only') return 'Arrivals, transfers and checkouts can be recorded; each one is rechecked when it is recorded.';
  const now =
    present === null ? '' : present > 0 ? plural(present, 'person', 'people') + ' present on record. ' : 'No one present on record. ';
  return now + 'New arrivals can’t be recorded until current readiness is approved.';
}
/** The people on record at the center: the current source first, else the approved opening count; null when withheld. */
export function readinessPresent(d: Pick<RView, 'basis' | 'counter'>): number | null {
  return d.basis?.counts.present ?? d.counter?.counts.present ?? null;
}
/**
 * The decision on record, read against the material it was made on. Saving newer material cancels an approval (and
 * answers a request for changes), so that decision is no longer the latest one (E2E 10 Dec 2026).
 */
export function readinessDecisionLine(d: Pick<RDeclaration, 'material_version' | 'decision'>): string {
  const x = d.decision;
  if (!x) return '';
  const what = readinessStateLabel(x.kind) + ' · ' + x.reason + ' · ' + dateTime(x.recorded_at);
  if (x.material_version === d.material_version) return 'Latest decision: ' + what;
  return x.kind === 'approved'
    ? 'Earlier approval, cancelled when newer details were saved: ' + what
    : 'Earlier request for changes, answered by newer details: ' + what;
}
/** The notice after a recorded command: what was done and what comes next. */
export function readinessDoneCopy(kind: RReceipt['kind'], state: RDeclaration['state'] | undefined): string {
  if (kind === 'material') return 'Draft saved. Press Check what will be sent again, then send it for approval.';
  if (kind === 'submit')
    return 'Sent for approval. The approver chosen for this center decides it next. If none is chosen yet, the Super Admin chooses one on the center’s page.';
  if (kind === 'decision') return state === 'approved' ? 'Readiness approved.' : 'Changes requested.';
  return 'Recorded.';
}
// The opening plans are shared with the center page's Send and Review (FI-26), so they live with the readiness copy.
export {
  OPENING_PLANS,
  hasOpening,
  openingCountMatches,
  openingPlanFor,
  openingPlanNote,
  openingPlanProblem,
} from '../../core/centre-readiness-copy';
/**
 * What the server refuses a submission for (its `blockers`). The approval reasons also listed under Why (not approved
 * yet, an earlier approval cancelled) don't stop a submission.
 */
const SUBMIT_BLOCKERS = new Set([
  'ACTIVE_ROOM_REQUIRED',
  'CENTRE_FACTS_UNKNOWN_OR_NOT_READY',
  'CENTRE_OVER_CAPACITY',
  'DUPLICATE_EVIDENCE',
  'EVIDENCE_NOT_CURRENT',
  'OPENING_NOT_FULLY_RECONCILED',
  'PERSON_NEEDS_UNKNOWN',
  'PERSON_SUPPORT_UNAVAILABLE',
  'ROOM_FACTS_UNKNOWN_OR_NOT_READY',
  'ROOM_OVER_CAPACITY',
  'ROOM_SET_CHANGED',
  'ROOM_SUPPORT_REVIEW_REQUIRED',
  'SOURCE_ENDED',
  'SOURCE_NOT_EFFECTIVE',
]);
/** 28 Dec 2026: a room that isn't accessible is never ready for people who need help to evacuate; the server refuses it too. */
const helpFits = (r: Draft['rooms'][number]): Draft['rooms'][number] =>
  r.accessible === 'no' && r.assisted === 'yes' ? { ...r, assisted: 'no' } : r;
export function readinessSubmitBlockers(reasons: readonly string[]): string[] {
  return reasons.filter((r) => SUBMIT_BLOCKERS.has(r));
}
const localDate = (s: string | null) => (s ? manilaInput(s) : '');
/** The server said no: nothing was saved. Its "too many records to check" is a 503, and just as sure. */
const definiteNo = (e: unknown) => !noAnswer(e) || (e instanceof ApiError && e.code === 'READINESS_LOCAL_LIMIT');
@Component({
  selector: 'app-live-centre-readiness',
  imports: [WhoDoes, DidNote, BackLink, NotHere, FormsModule, RouterLink, Icon, TabKeys],
  templateUrl: './centre-readiness.html',
  styleUrls: ['../readiness-opening.css', './centre-readiness.css'],
})
export class LiveCentreReadiness {
  readonly api = inject(CentreReadinessApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  private params = toSignal(this.route.paramMap);
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'centre-readiness') && can(this.access.current(), 'sakuna', 'Centre readiness', 'View'),
  );
  readonly privateAllowed = computed(
    () => this.canView() && can(this.access.current(), 'sakuna', 'Centre readiness', 'View readiness private'),
  );
  readonly rows = signal<RCentre[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly query = signal('');
  readonly loaded = signal(false);
  /** The words the list was last searched with: the empty state names them. */
  readonly searched = signal('');
  /** The list loads on its own (beside a chosen center), so it never holds up a read or a write of that center. */
  readonly listBusy = signal(false);
  /** The empty state and the list offer the center directory only to someone who can open it. */
  readonly canOpenDirectory = computed(() => canOpenSub(this.access.current(), 'sakuna', 'centre-profiles'));
  /** EC-5 (25 Dec 2026): a center whose profile changed is linked again in its Setup, for someone who can open it. */
  readonly canOpenSetup = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'centre-configuration') &&
      can(this.access.current(), 'sakuna', 'Centre configuration', 'View'),
  );
  readonly detail = signal<RView | null>(null);
  readonly latest = signal<RView | null>(null);
  readonly draft = signal<Draft>(blank());
  readonly step = signal<Step>('declaration');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** S7 (25 Dec 2026): Next, Back and Review take the focus to the heading of the step they open; the tabs keep it. */
  goStep(step: Step) {
    if (step === this.step()) return;
    this.step.set(step);
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.rmain h2')?.focus(), { injector: this.injector });
  }
  readonly history = signal<RHistory[]>([]);
  readonly historyCursor = signal<string | null>(null);
  readonly historyError = signal('');
  readonly historyBusy = signal(false);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly diagnosticCode = signal('');
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly dirty = signal(false);
  readonly pending = inject(UnconfirmedSave).mark;
  readonly storageError = signal(false);
  readonly receipt = signal<RReceipt | null>(null);
  readonly reviewed = signal<{ material: RMaterial; basis: string; version: number; materialVersion: number } | null>(null);
  readonly reason = signal('');
  readonly decisionReviewed = signal(false);
  readonly executionCopy = readinessExecutionCopy;
  readonly presentNow = readinessPresent;
  readonly decisionLine = readinessDecisionLine;
  /** "1 person / 1 family" in the opening counts. */
  readonly plural = plural;
  readonly stateLabel = readinessStateLabel;
  readonly actionLabel = readinessActionLabel;
  readonly reasonLabel = readinessReasonLabel;
  /** S6 (26 Dec 2026): who inside needs another room, or has needs to record, while check-in stays open. */
  readonly attention = computed(() => centreAttentionText(this.detail()));
  /**
   * 28 Dec 2026: what a newer version does to check-in at a center that takes people in now. An older server ends the approval
   * with the first draft saved; a newer one goes on with it until the next one is approved, unless a version says that the
   * center isn't ready.
   */
  readonly newerNote = computed(() => {
    const d = this.detail();
    if (!d?.applicability.available) return '';
    if (!keepsApproval(d))
      return this.canPrepare()
        ? 'Check-in is open now. Saving a draft here ends this approval: check-in stops until the new one is approved.'
        : '';
    if (this.canPrepare() && this.dirty() && this.draft().ready === 'no')
      return 'Check-in is open now. Saving the whole center as not ready stops it until a new version is approved.';
    return d.in_force && d.declaration?.state !== 'approved'
      ? 'Check-in goes on with what was approved ' + dateTime(d.in_force.approved_at) + ', until the newer one is approved.'
      : '';
  });
  readonly onlyApprover = ONLY_APPROVER_NOTE;
  readonly plans = OPENING_PLANS;
  readonly planNote = openingPlanNote;
  readonly hasOpening = hasOpening;
  readonly facts: Fact[] = ['unknown', 'yes', 'no'];
  readonly steps: Step[] = ['declaration', 'opening', 'review', 'decision', 'history'];
  readonly locked = computed(
    () => this.busy() || this.writing() || !!this.pending() || this.storageError() || this.conflict() || !!this.latest(),
  );
  readonly actual = computed(
    () =>
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      !this.detail()?.actor.viewing_as,
  );
  readonly canPrepare = computed(
    () =>
      this.privateAllowed() &&
      this.actual() &&
      can(this.access.current(), 'sakuna', 'Centre readiness', 'Prepare centre readiness') &&
      !!this.detail()?.capabilities.prepare,
  );
  readonly canSubmit = computed(
    () =>
      this.privateAllowed() &&
      this.actual() &&
      can(this.access.current(), 'sakuna', 'Centre readiness', 'Submit centre readiness') &&
      !!this.detail()?.capabilities.submit,
  );
  /** Whoever sent the center for approval doesn't decide it: both servers say this person may, and only the newer one refuses. */
  readonly ownSubmission = computed(() => sentByThisPerson(this.detail()));
  readonly canDecide = computed(
    () =>
      this.privateAllowed() &&
      this.actual() &&
      can(this.access.current(), 'sakuna', 'Centre readiness', 'Approve centre readiness') &&
      !!this.detail()?.capabilities.approve &&
      !this.ownSubmission(),
  );
  readonly currentSubmission = computed(() => {
    const d = this.detail();
    return !!d?.basis && d.declaration?.state === 'submitted' && !!d.declaration.submission && !sentChanged(d);
  });
  /**
   * Review pressed with boxes empty: they turn red and one line names each by its label (live test D1.16, 24 Dec 2026:
   * "Enter a source, source revision and opening source…" never said which one was missing).
   */
  readonly reviewTried = signal(false);
  private readonly reviewMissing = computed(() => {
    const f = this.draft();
    const all: [string, string, boolean][] = [
      ['source', 'Who confirmed this', !f.source.trim()],
      ['source_revision', 'Version or date of the source', !f.source_revision.trim()],
      ['effective', 'Applies from', !f.effective],
      ['evidence', 'Evidence', !f.evidence.length],
      ['opening_source', 'Source of the opening counts', !f.opening_source.trim()],
    ];
    return all.filter((m) => m[2]);
  });
  readonly reviewBad = computed<ReadonlySet<string>>(() => new Set(this.reviewTried() ? this.reviewMissing().map((m) => m[0]) : []));
  /** The missing-boxes line follows the boxes as they are filled, so it never outlives them on another tab. */
  readonly reviewLine = computed(() => {
    const miss = this.reviewTried() ? this.reviewMissing() : [];
    return miss.length ? 'Fill in the boxes in red: ' + miss.map((m) => m[1]).join(', ') + '. Nothing was saved.' : '';
  });
  /** The chosen opening plan can't be approved for this center (live test D3.0). */
  readonly planProblem = computed(() => {
    const d = this.detail();
    return d ? openingPlanProblem(this.draft().intent, d) : '';
  });
  private epoch = 0;
  private controller = new AbortController();
  private closed = false;
  constructor() {
    revealRefusals(() => this.error());
    effect(() => {
      this.actor();
      this.canView();
      this.privateAllowed();
      this.params();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.closed = true;
      this.epoch++;
      this.controller.abort();
    });
  }
  private storageKey() {
    return 'milagros.readiness.pending.v1:' + encodeURIComponent(this.config.baseUrl ?? 'none') + ':' + encodeURIComponent(this.actor());
  }
  /** N14: the address leads to no center this person is assigned: said beside the list, with the way back. */
  readonly missing = signal(false);
  private reset() {
    this.missing.set(false);
    this.epoch++;
    this.controller.abort();
    this.controller = new AbortController();
    this.rows.set([]);
    this.cursor.set(null);
    this.loaded.set(false);
    this.clearPrivate();
    this.pending.set(null);
    this.storageError.set(false);
    this.busy.set(false);
    this.listBusy.set(false);
    this.writing.set(false);
    this.error.set('');
    this.diagnosticCode.set('');
    this.notice.set('');
    if (!this.canView()) return;
    try {
      const raw = sessionStorage.getItem(this.storageKey());
      if (raw) {
        const p = JSON.parse(raw) as Pending;
        if (
          p.namespace !== 'S05-READINESS-1' ||
          !uuid.test(p.uuid) ||
          !uuid.test(p.centre) ||
          !['material', 'submit', 'decision'].includes(p.kind) ||
          p.actor !== this.actor() ||
          Object.keys(p).sort().join(',') !== 'actor,centre,kind,namespace,uuid'
        )
          throw Error();
        this.pending.set(p);
      }
    } catch {
      this.storageError.set(true);
      this.error.set('The note of your last save couldn’t be read.');
    }
    // Readiness B (owner, 8 Dec 2026): the assigned centers stay listed beside a chosen center.
    const id = this.params()?.get('id');
    if (id) void this.open(id);
    void this.load();
  }
  /** N24, N25 (25 Dec 2026): the material being filled in and the decision's reason; leaving asks first (`core/typed-work.ts`). */
  readonly typed = typedWork({
    read: () => ({ material: this.draft(), reason: this.reason() }),
    write: (v) => {
      this.draft.set(v.material);
      this.reason.set(v.reason);
      this.dirty.set(true);
    },
    key: () => 'readiness:' + (this.params()?.get('id') ?? ''),
    ask: 'What you entered for this center’s readiness isn’t saved. Leave this page and discard it?',
  });
  private clearPrivate() {
    // What was typed stays in memory for this person, the center's records do not.
    this.typed.keep();
    this.detail.set(null);
    this.latest.set(null);
    this.draft.set(blank());
    this.reviewed.set(null);
    this.history.set([]);
    this.historyCursor.set(null);
    this.historyError.set('');
    this.historyBusy.set(false);
    this.receipt.set(null);
    this.reason.set('');
    this.decisionReviewed.set(false);
    this.dirty.set(false);
    this.conflict.set(false);
    this.reviewTried.set(false);
    this.step.set('declaration');
  }
  private errorMessage(e: unknown) {
    this.diagnosticCode.set(e instanceof ApiError ? e.code : '');
    return e instanceof ApiError && e.code.startsWith('READINESS_')
      ? readinessReasonLabel(e.code, this.detail()?.declaration?.state)
      : describeError(e);
  }
  private fail(e: unknown) {
    this.error.set(this.errorMessage(e));
    // It says who decides, not what this person may see: the center and what was typed stay.
    if (e instanceof ApiError && e.code === 'READINESS_SELF_DECISION') return;
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.clearPrivate();
      this.rows.set([]);
      this.cursor.set(null);
      this.loaded.set(false);
    }
  }
  async load(more = false) {
    if (!this.canView() || this.listBusy() || this.writing()) return;
    const epoch = this.epoch;
    this.listBusy.set(true);
    if (!this.detail() && !this.busy()) {
      this.error.set('');
      this.diagnosticCode.set('');
    }
    if (!more) {
      this.rows.set([]);
      this.cursor.set(null);
      this.loaded.set(false);
      this.searched.set(this.query().trim());
    }
    try {
      const p = await this.api.centres(this.query().trim(), more ? (this.cursor() ?? undefined) : undefined, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.rows.update((rows) => (more ? [...rows, ...p.items.filter((r) => !rows.some((o) => o.id === r.id))] : p.items));
      this.cursor.set(p.next_cursor);
      this.loaded.set(true);
    } catch (e) {
      if (epoch === this.epoch) this.fail(e);
    } finally {
      if (epoch === this.epoch) this.listBusy.set(false);
    }
  }
  clearSearch() {
    this.query.set('');
    void this.load();
  }
  async open(id: string, compare = false) {
    if (!this.canView() || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.diagnosticCode.set('');
    this.missing.set(false);
    try {
      const d = await this.api.get(id, this.controller.signal);
      if (epoch !== this.epoch) return;
      this.validateView(d, id);
      if (compare && d.capabilities.view_private) this.latest.set(d);
      else {
        if (!d.capabilities.view_private) this.typed.keep();
        this.apply(d);
        if (d.capabilities.view_private && this.typed.bringBack())
          this.notice.set('What you typed before is back. Check it before you save or send it.');
        if (compare && !d.capabilities.view_private)
          this.notice.set('You can’t see this center’s private details anymore, so they are no longer shown here.');
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (!this.detail() && noSuchRecord(e)) this.missing.set(true);
      else this.fail(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private validateView(d: RView, id: string) {
    if (
      !isReadinessPhysicalExecution(d.applicability?.physical_execution) ||
      d.contract !== 'S05-READINESS-1' ||
      d.centre.id !== id ||
      d.actor.person_id !== this.access.current().id
    )
      throw new ApiError(409, 'READINESS_VIEW_MISMATCH', 'The response does not match the selected center and current actor.');
  }
  private apply(d: RView) {
    this.detail.set(d);
    this.latest.set(null);
    this.conflict.set(false);
    this.dirty.set(false);
    this.reviewed.set(null);
    this.reason.set('');
    this.decisionReviewed.set(false);
    this.history.set([]);
    this.historyCursor.set(null);
    this.historyError.set('');
    this.receipt.set(null);
    this.reviewTried.set(false);
    this.fillDraft(d);
    this.step.set(d.declaration?.state === 'submitted' ? 'decision' : 'declaration');
    this.typed.settled();
  }
  private fillDraft(d: RView) {
    const m = d.declaration?.material,
      f = blank();
    if (m) {
      Object.assign(f, {
        source: m.source,
        source_revision: m.source_revision,
        evidence: m.evidence.map((e) => e.id),
        effective: localDate(m.effective),
        expires: localDate(m.expires),
        centre_limit: m.centre_limit === null ? '' : String(m.centre_limit),
        ready: m.ready,
        rooms: m.rooms.map((r) => helpFits({ ...r, limit: r.limit === null ? '' : String(r.limit) })),
        intent: m.opening.intent,
        opening_source: m.opening.source,
        remaining_present: m.opening.remaining_present === null ? '' : String(m.opening.remaining_present),
        remaining_reserved: m.opening.remaining_reserved === null ? '' : String(m.opening.remaining_reserved),
        basis_reviewed: m.opening.basis_reviewed,
        non_overlap: m.opening.non_overlap,
      });
    } else
      f.rooms =
        d.basis?.rooms.map((r) => ({
          room_id: r.room_id,
          limit: '',
          ready: 'unknown',
          accessible: 'unknown',
          medical: 'unknown',
          assisted: 'unknown',
        })) ?? [];
    // Live test D3.0: material copied from the first approval set the first opening count again; open on the plan that fits.
    if (openingPlanProblem(f.intent, d)) f.intent = openingPlanFor(d);
    this.draft.set(f);
  }
  update<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (this.locked() || !this.canPrepare()) return;
    this.draft.update((f) => ({ ...f, [key]: value }));
    this.dirty.set(true);
    this.reviewed.set(null);
  }
  room(id: string, key: 'limit' | 'ready' | 'accessible' | 'medical' | 'assisted', value: string) {
    if (this.locked() || !this.canPrepare()) return;
    this.draft.update((f) => ({ ...f, rooms: f.rooms.map((r) => (r.room_id === id ? helpFits({ ...r, [key]: value }) : r)) }));
    this.dirty.set(true);
    this.reviewed.set(null);
  }
  evidence(id: string, checked: boolean) {
    this.update(
      'evidence',
      checked ? [...this.draft().evidence.filter((e) => e !== id), id] : this.draft().evidence.filter((e) => e !== id),
    );
  }
  readonly w = plainKey;
  readonly when = dateTime;
  roomName(id: string) {
    return this.detail()?.basis?.rooms.find((r) => r.room_id === id)?.name ?? 'Unnamed room';
  }
  /**
   * The first people count that can't be right, by the name of its box, and the tab it is on. A number that was saved
   * before the limit may stay.
   */
  private countProblem(): { line: string; step: 'declaration' | 'opening' } | null {
    const f = this.draft(),
      saved = this.detail()?.declaration?.material;
    const boxes: [string, string, 'declaration' | 'opening', number | null | undefined][] = [
      [f.centre_limit, 'Center person limit', 'declaration', saved?.centre_limit],
      ...f.rooms.map((r): [string, string, 'declaration', number | null | undefined] => [
        r.limit,
        this.roomName(r.room_id) + ' · person limit',
        'declaration',
        saved?.rooms.find((x) => x.room_id === r.room_id)?.limit,
      ]),
      [f.remaining_present, 'Remaining present people', 'opening', saved?.opening.remaining_present],
      [f.remaining_reserved, 'Remaining reserved people', 'opening', saved?.opening.remaining_reserved],
    ];
    for (const [typed, label, step, was] of boxes)
      try {
        const n = readinessNumber(typed, label);
        if (n !== null && n > READINESS_PEOPLE_MAX && n !== was) return { line: label + ': enter 100,000 or less.', step };
      } catch (e) {
        return { line: e instanceof Error ? e.message : label, step };
      }
    return null;
  }
  centreLabel(id: string) {
    const d = this.detail();
    return d?.centre.id === id ? d.centre.name : (this.rows().find((r) => r.id === id)?.name ?? '');
  }
  /** 25 Dec 2026: one piece of evidence in everyday words. The server never says who checked it, and leaves blanks as they are. */
  evidenceLine(e: NonNullable<RView['basis']>['evidence'][number]) {
    const source = [e.source, e.source_revision].filter((v) => v?.trim()).join(' · ');
    return [
      this.w(e.kind),
      this.w(e.status),
      e.current ? 'current' : 'needs review',
      source || 'no source given',
      e.effective ? 'from ' + this.when(e.effective) : 'no start date',
      e.expires ? 'until ' + this.when(e.expires) : 'no end date',
      ...(e.withdrawn ? ['withdrawn'] : []),
    ].join(' · ');
  }
  /** A room fact's column name, for its card on a phone. */
  factLabel(key: string) {
    return key === 'ready' ? 'Ready for use' : key.charAt(0).toUpperCase() + key.slice(1);
  }
  evidenceName(id: string) {
    return this.detail()?.basis?.evidence.find((e) => e.id === id)?.subject ?? 'Evidence on record';
  }
  review() {
    const d = this.detail();
    if (this.locked() || !this.canPrepare() || !d?.basis) return;
    const miss = this.reviewMissing();
    if (miss.length) {
      this.reviewTried.set(true);
      this.error.set('');
      this.diagnosticCode.set('');
      // The tab with the first red box opens, so the person sees it.
      this.goStep(miss.some((m) => m[0] !== 'opening_source') ? 'declaration' : 'opening');
      return;
    }
    this.reviewTried.set(false);
    // The plan's own line under Opening plan says why (and goes once a fitting plan is chosen).
    if (this.planProblem()) {
      this.error.set('');
      this.goStep('opening');
      return;
    }
    const count = this.countProblem();
    if (count) {
      this.error.set(count.line);
      this.diagnosticCode.set('');
      this.goStep(count.step);
      return;
    }
    try {
      const f = this.draft();
      for (const [s, label] of [
        [f.source, 'Who confirmed this'],
        [f.source_revision, 'Version or date of the source'],
        [f.opening_source, 'Source of the opening counts'],
      ])
        if (s.length > 2000) throw Error(label + ': use 2,000 characters or fewer.');
      const effective = localReadinessDate(f.effective),
        expires = f.expires ? localReadinessDate(f.expires) : null;
      if (expires && Date.parse(expires) <= Date.parse(effective)) throw Error('Applies until has to be after Applies from.');
      const evidence = f.evidence.map((id) => {
        const e = d.basis!.evidence.find((e) => e.id === id);
        if (!e) throw Error('The evidence you ticked changed. Press Compare latest center details, then check it again.');
        return { id: e.id, version: e.version };
      });
      if (!evidence.length) throw Error('Tick at least one piece of evidence.');
      const material: RMaterial = {
        source: f.source,
        source_revision: f.source_revision,
        evidence,
        effective,
        expires,
        centre_limit: readinessNumber(f.centre_limit),
        ready: f.ready,
        rooms: f.rooms.map((r) => ({ ...r, limit: readinessNumber(r.limit) })),
        opening: {
          intent: f.intent,
          source: f.opening_source,
          remaining_present: readinessNumber(f.remaining_present),
          remaining_reserved: readinessNumber(f.remaining_reserved),
          basis_reviewed: f.basis_reviewed,
          non_overlap: f.non_overlap,
        },
      };
      this.reviewed.set({
        material,
        basis: d.basis.basis_hash,
        version: d.declaration?.version ?? 0,
        materialVersion: d.declaration?.material_version ?? 0,
      });
      this.error.set('');
      this.diagnosticCode.set('');
      this.goStep('review');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Check what you entered, then try again.');
    }
  }
  savedMatchesReview() {
    return (
      !!this.reviewed() &&
      !!this.detail()?.declaration?.material &&
      JSON.stringify(this.reviewed()!.material) === JSON.stringify(this.detail()!.declaration!.material)
    );
  }
  /**
   * Why Send for approval is greyed, or '' when it can be sent. Live test D1.19 (24 Dec 2026): it was offered while Why
   * listed what the server then refused it for.
   */
  submitBlock(d: RView): string {
    const s = d.declaration?.state;
    if (!this.canSubmit()) return 'Your access doesn’t include sending readiness to the MDRRMO.';
    if (!this.savedMatchesReview()) return 'Save the draft first. Then press Check what will be sent again, and send it.';
    if (s === 'submitted') return 'This is already with the MDRRMO.';
    if (s === 'approved') return 'This is already approved.';
    if (s !== 'draft') return 'Save the draft again first, then send it.';
    if (!this.savedStands(d)) return 'The center’s details changed after this was saved. Save it again, then send it.';
    const plan = openingPlanProblem(this.reviewed()?.material.opening.intent, d);
    if (plan) return plan;
    const blockers = readinessSubmitBlockers(d.newer_reasons ?? d.applicability.reasons);
    return blockers.length ? 'You can send it once these are fixed: ' + blockers.map((r) => readinessReasonLabel(r, s)).join(' ') : '';
  }
  /**
   * Whether the saved draft is still about the center as it is. With a newer server families keep arriving while a draft is
   * written, so who is inside may differ there; its profile and setup may not.
   */
  private savedStands(d: RView): boolean {
    const was = d.declaration?.material_basis;
    if (!was || !d.basis) return false;
    return keepsApproval(d) ? was.source_hash === d.basis.source_hash : was.basis_hash === d.basis.basis_hash;
  }
  /** Why Approve can't be used for what was sent (live test D3.0: the MDRRMO learned it only from a refusal). */
  approveBlock(d: RView): string {
    const intent = d.declaration?.material?.opening.intent;
    if (!openingPlanProblem(intent, d)) return '';
    return (
      'This can’t be approved: ' +
      (intent === 'establish' ? 'it sets the first opening count, but one is already on record.' : 'no opening count is on record yet.') +
      ' Request changes so the preparer chooses “' +
      OPENING_PLANS[openingPlanFor(d)] +
      '” in Opening plan.'
    );
  }
  /** A line under Why. The MDRRMO's own reason for changes is at the top of step 1 (`askedChanges`). */
  why(code: string, d: RView): string {
    return readinessReasonLabel(code, d.declaration?.state);
  }
  /**
   * The MDRRMO's latest request for changes, while it is still being answered (asked, or a new draft not yet sent), for
   * the top of step 1 (live test D1.23; FI-26, 24 Dec 2026: the reason was under Why or Declaration history only).
   */
  askedChanges(d: RView): { reason: string; at: string } | null {
    const x = d.declaration?.decision,
      s = d.declaration?.state;
    if (x?.kind !== 'changes_requested' || !x.reason.trim() || (s !== 'changes_requested' && s !== 'draft')) return null;
    return { reason: x.reason.trim(), at: dateTime(x.recorded_at) };
  }
  /** The summary's opening count, in place of the server's "opening generation" number (live test D1.21). */
  openingCount(d: RView): string {
    if (!d.capabilities.view_private) return 'Withheld';
    if (d.counter) return plural(d.counter.counts.present, 'person', 'people') + ' on record';
    return hasOpening(d) ? 'On record' : 'Not set yet';
  }
  planLabel(intent: string): string {
    return OPENING_PLANS[intent as Draft['intent']] ?? this.w(intent);
  }
  /** The count as it is at this press, for facts that still stand (`basisNow`); '' when nothing may be sent. */
  private async countNow(d: RView): Promise<string> {
    const epoch = this.epoch;
    this.writing.set(true);
    this.error.set('');
    try {
      const now = await basisNow(this.api, d.centre.id, d);
      return epoch === this.epoch ? now : '';
    } catch (e) {
      if (epoch === this.epoch) {
        this.fail(e);
        this.notice.set('Nothing was saved.');
      }
      return '';
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async save() {
    const d = this.detail(),
      r = this.reviewed();
    if (!d || !r || !this.canPrepare() || this.locked()) return;
    const now = keepsApproval(d) && r.basis === d.basis?.basis_hash ? await this.countNow(d) : r.basis;
    if (!now) return;
    await this.command('material', (p) =>
      this.api.save(d.centre.id, {
        client_uuid: p.uuid,
        expected_version: r.version,
        expected_material_version: r.materialVersion,
        expected_basis_hash: now,
        material: structuredClone(r.material),
      }),
    );
  }
  async submit() {
    const d = this.detail(),
      r = this.reviewed();
    if (
      !d?.declaration ||
      !r ||
      !this.canSubmit() ||
      this.locked() ||
      !this.savedMatchesReview() ||
      d.declaration.state !== 'draft' ||
      (!keepsApproval(d) && r.basis !== d.declaration.material_basis?.basis_hash) ||
      !!this.submitBlock(d)
    )
      return;
    const now = keepsApproval(d) ? await this.countNow(d) : r.basis;
    if (!now) return;
    await this.command('submit', (p) =>
      this.api.submit(d.centre.id, {
        client_uuid: p.uuid,
        expected_version: r.version,
        expected_material_version: r.materialVersion,
        expected_basis_hash: now,
      }),
    );
  }
  async decide(decision: 'approved' | 'changes_requested') {
    const d = this.detail(),
      r = d?.declaration;
    if (
      !d?.basis ||
      !r?.submission ||
      r.state !== 'submitted' ||
      !this.canDecide() ||
      this.locked() ||
      !this.decisionReviewed() ||
      !this.reason().trim() ||
      this.reason().length > 2000 ||
      (decision === 'approved' && (!this.currentSubmission() || !!this.approveBlock(d)))
    )
      return;
    // 28 Dec 2026: whoever was checked in while the approver read made the press fail, and on a busy night the next one too.
    const now = keepsApproval(d) ? await this.countNow(d) : d.basis.basis_hash;
    if (!now) return;
    await this.command('decision', (p) =>
      this.api.decide(d.centre.id, {
        client_uuid: p.uuid,
        expected_version: r.version,
        expected_material_version: r.material_version,
        expected_basis_hash: now,
        submission_id: r.submission!.id,
        decision,
        reason: this.reason().trim(),
      }),
    );
  }
  private async command(kind: Pending['kind'], send: (p: Pending) => Promise<ROutcome>) {
    const d = this.detail();
    if (!d) return;
    const epoch = this.epoch,
      key = this.storageKey(),
      p: Pending = { namespace: 'S05-READINESS-1', uuid: crypto.randomUUID(), centre: d.centre.id, kind, actor: this.actor() };
    try {
      sessionStorage.setItem(key, JSON.stringify(p));
    } catch {
      this.storageError.set(true);
      this.error.set('Nothing was sent.');
      return;
    }
    this.pending.set(p);
    this.writing.set(true);
    this.error.set('');
    this.diagnosticCode.set('');
    this.notice.set('');
    let answered = false;
    try {
      const outcome = await send(p);
      answered = true;
      if (epoch !== this.epoch) return;
      this.accept(outcome, p);
    } catch (e) {
      // Only the answer to this first sending counts; a later check of an unknown result never clears its mark. Whatever
      // either server refused was not saved, so no mark stays to lock every center in this tab (final check, 25 Dec 2026:
      // READINESS_SELF_DECISION was missing from a list of known refusals). A refusal that signs the person out, or that
      // comes once they opened another center, takes its mark away too.
      const rejected = !answered && definiteNo(e),
        shown = rejected && this.dropMark(key, p);
      if (epoch !== this.epoch) {
        if (!shown || p.actor !== this.actor()) return;
        // Another center is open by now, with this save marked as unknown: it says how that ended. Once this page is closed, a
        // message over whatever page is open does (check of round 3, 25 Dec 2026: nobody was told).
        const centre = this.centreLabel(p.centre),
          said = 'Nothing was saved' + (centre ? ' for ' + centre : '') + ': your last save was refused. ' + this.errorMessage(e);
        if (this.closed) this.toasts.error(said);
        else {
          this.notice.set('');
          this.error.set(said);
        }
        return;
      }
      if (rejected) {
        if (e instanceof ApiError && e.status === 409) {
          this.conflict.set(true);
          this.error.set(this.errorMessage(e));
          const reasons = e.details && typeof e.details === 'object' ? (e.details as { reasons?: unknown }).reasons : null;
          if (Array.isArray(reasons))
            this.error.update(
              (s) =>
                s +
                ' ' +
                reasons
                  .filter((r): r is string => typeof r === 'string')
                  .map((r) => readinessReasonLabel(r, this.detail()?.declaration?.state))
                  .join(' '),
            );
          // Words review (25 Dec 2026): "review it again" named no button any more, and the approver has none to check with.
          this.notice.set(
            'Nothing was saved. What you entered is kept: compare the latest center details, then ' +
              (kind === 'decision' ? 'decide again.' : 'press Check what will be sent again.'),
          );
        } else {
          this.fail(e);
          this.notice.set('Nothing was saved.');
        }
      } else {
        // The card of the unconfirmed save, right under this line, says what it means and what to do (C1, 25 Dec 2026).
        this.fail(e);
        this.error.set('No clear answer came back.');
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  private accept(o: ROutcome, p: Pending) {
    if (
      o.original.namespace !== p.namespace ||
      o.original.client_uuid !== p.uuid ||
      o.original.kind !== p.kind ||
      o.original.centre_id !== p.centre ||
      o.original.acting_person_id !== this.access.current().id ||
      o.original.actor_user_id !== o.current.actor.user_id ||
      p.actor !== this.actor()
    )
      throw new ApiError(409, 'READINESS_RECEIPT_MISMATCH', 'Receipt does not match the pending command.');
    this.validateView(o.current, p.centre);
    this.clearPending();
    this.apply(o.current);
    this.receipt.set(o.original);
    this.notice.set(
      readinessDoneCopy(o.original.kind, o.current.declaration?.state) +
        ' ' +
        readinessExecutionCopy(o.current.applicability.physical_execution, readinessPresent(o.current)),
    );
    this.toasts.success(
      o.original.kind === 'submit'
        ? 'Readiness sent for approval.'
        : o.original.kind === 'decision'
          ? 'Readiness decision recorded.'
          : 'Readiness draft saved.',
    );
  }
  private clearPending() {
    try {
      sessionStorage.removeItem(this.storageKey());
      this.pending.set(null);
    } catch {
      this.storageError.set(true);
    }
  }
  /** The mark of a refused save goes from the browser, under whoever sent it, and from the page. True when the page showed it. */
  private dropMark(key: string, p: Pending): boolean {
    const shown = this.pending()?.uuid === p.uuid;
    try {
      const kept = sessionStorage.getItem(key);
      if (kept && (JSON.parse(kept) as Pending).uuid === p.uuid) sessionStorage.removeItem(key);
      if (shown) this.pending.set(null);
    } catch {
      this.storageError.set(true);
    }
    return shown;
  }
  /** That save never arrived. What was typed stays; the next save goes out on the version it was typed on (no. 1). */
  private notSaved(p: Pending, now: RView) {
    this.validateView(now, p.centre);
    const here = this.detail()?.centre.id === p.centre,
      name = here ? '' : this.centreLabel(p.centre);
    this.clearPending();
    if (here && !now.capabilities.view_private) this.apply(now);
    this.notice.set(
      here
        ? 'It was not saved. Check the details, then press it again.'
        : 'Your last save' + (name ? ' for ' + name : '') + ' was not saved. Open that center to do it again.',
    );
  }
  async recover() {
    const p = this.pending(),
      epoch = this.epoch;
    if (!p || this.busy() || this.writing() || !this.canView()) return;
    this.busy.set(true);
    this.error.set('');
    this.diagnosticCode.set('');
    try {
      const answer = await askSaved(
        'READINESS_COMMAND_NOT_FOUND',
        () => this.api.receipt(p.uuid, this.controller.signal),
        () => this.api.get(p.centre, this.controller.signal),
      );
      if (epoch !== this.epoch) return;
      if (answer.saved !== null) this.accept(answer.saved, p);
      else this.notSaved(p, answer.now);
    } catch (e) {
      if (epoch === this.epoch) {
        const unsure = 'We still can’t tell if it was saved. Check again in a moment, and don’t record it again.';
        this.fail(e);
        // Someone whose access ended reads that first: it is why the page emptied.
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.notice.set(unsure);
        else this.error.set(unsure);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    const d = this.latest();
    if (!d || this.writing() || this.pending()) return;
    const f = structuredClone(this.draft());
    this.apply(d);
    if (this.privateAllowed() && d.basis) {
      const current = this.draft();
      this.draft.set({
        ...f,
        rooms: d.basis.rooms.map(
          (r) =>
            f.rooms.find((old) => old.room_id === r.room_id) ??
            current.rooms.find((old) => old.room_id === r.room_id) ?? {
              room_id: r.room_id,
              limit: '',
              ready: 'unknown',
              accessible: 'unknown',
              medical: 'unknown',
              assisted: 'unknown',
            },
        ),
        basis_reviewed: false,
        non_overlap: false,
      });
      this.dirty.set(true);
      this.typed.touch();
    }
    this.notice.set(
      'The latest details are loaded and what you entered is kept. Check the evidence and everyone present or expected again before you send it.',
    );
    this.step.set('opening');
  }
  async loadHistory(more = false) {
    const d = this.detail(),
      epoch = this.epoch;
    if (!d?.capabilities.view_history || this.historyBusy() || this.writing()) return;
    this.historyBusy.set(true);
    this.historyError.set('');
    try {
      const current = await this.api.get(d.centre.id, this.controller.signal);
      if (epoch !== this.epoch || this.detail()?.centre.id !== d.centre.id) return;
      this.validateView(current, d.centre.id);
      if (!current.capabilities.view_private) {
        this.typed.keep();
        this.apply(current);
        this.step.set('history');
        this.historyBusy.set(true);
      }
      const p = await this.api.history(d.centre.id, more ? (this.historyCursor() ?? undefined) : undefined, this.controller.signal);
      if (epoch !== this.epoch || this.detail()?.centre.id !== d.centre.id) return;
      if (p.items.some((h) => h.snapshot.material === null) && this.detail()?.capabilities.view_private) {
        this.apply({
          ...current,
          capabilities: { ...current.capabilities, prepare: false, submit: false, approve: false, view_private: false },
          basis: null,
          counter: null,
          declaration: current.declaration
            ? { ...current.declaration, material: null, material_basis: null, submission: null, decision: null }
            : null,
          applicability: {
            available: false,
            reasons: ['READINESS_PRIVATE_REQUIRED'],
            source_authority: 'unavailable',
            physical_execution: 'unavailable',
          },
        });
        this.step.set('history');
        this.historyBusy.set(true);
      }
      this.history.update((rows) => (more ? [...rows, ...p.items.filter((h) => !rows.some((r) => r.id === h.id))] : p.items));
      this.historyCursor.set(p.next_cursor);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && [401, 403].includes(e.status)) this.fail(e);
        else this.historyError.set(describeError(e));
      }
    } finally {
      if (epoch === this.epoch) this.historyBusy.set(false);
    }
  }
}
