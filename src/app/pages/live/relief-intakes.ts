import { RowOpen } from '../row-open';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ManilaPipe } from '../../core/dates';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { keepSearch } from '../../core/list-search';
import { searchWhenIdle } from '../../core/search-as-you-type';
import { API_CONFIG } from '../../core/api-config';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefCoverageApi } from '../../core/relief-coverage-api';
import type { DecisionDetailR2 } from '../../core/relief-coverage-extension';
import { ReliefIntakeAssessmentModel } from '../../core/relief-intake-assessment';
import type { AssessmentFilter } from '../../core/relief-intake-assessment';
import { distributionPhaseLabel } from '../../core/relief-distribution-view';
import { handOutPrograms } from '../../core/relief-program-summary';
import { CurrentRound } from '../../core/relief-current-round';
import { reliefCell, rememberGive } from '../../core/relief-give-memo';
import type { StaffDetail, StaffQueue } from '../../core/relief-intake-types';
import { qtyUnit } from '../../core/relief-qty';
import { familyTitle } from '../../core/relief-family';
import {
  ENDED_OPERATION_LINE,
  closesBeforeNextPack,
  giveLapsed,
  openingTime,
  programStopped,
  reasonText,
  reliefOperationEnded,
} from '../../core/relief-reason-text';
import { needsProgram } from '../../core/relief-needs-program';
import { unconfirmedStep } from '../../core/relief-b-pending';
import { Toasts } from '../../core/toast';
import { ChipRow, Icon } from '../../core/ui';
import { reliefAppWord, reliefStageTone } from '../relief-steps';
import { ReliefTabs } from './relief-kit';
import { ApiError, describeError } from '../../core/api-client';
import { isRefused } from '../../core/refused-read';
import { ReliefRefused, ReliefStepRecord } from './relief-step-record';
import type { RecordStep } from './relief-step-record';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { startReviewing } from '../../core/relief-review-start';
import { TypedParts, typedWork } from '../../core/typed-work';
import { ReliefOperationPage } from './relief-operation';
import { ReliefCoveragePage } from './relief-coverage';
import { ReliefDecisionPage } from './relief-decision';
import { ReliefPhysicalPage } from './relief-physical';
import { dateTime, fmtDate, shownFrom } from '../../core/dates';
import { CursorPager } from './live-bits';
import { NotHere } from '../not-here';
import { BackLink } from '../back-link';
import { barangayName } from '../../core/barangays';
import { WhoCanNote } from './who-can';

const BASE = '/sakuna/relief-and-logistics/needs';
/** The five steps of a family's relief request, shown one under the other on the request's own page. */
export type RequestStep = 'request' | 'program' | 'coverage' | 'decision' | 'handout';
/** The address of each step under the request (`needs/:id/:step`); older links to these addresses keep working. */
export const STEP_PATHS: Record<RequestStep, string> = {
  request: 'request',
  program: 'assessment',
  coverage: 'coverage',
  decision: 'decision',
  handout: 'physical',
};
const STEP_BY_PATH = Object.fromEntries(Object.entries(STEP_PATHS).map(([k, v]) => [v, k])) as Record<string, RequestStep>;
const ORDER: RequestStep[] = ['request', 'program', 'coverage', 'decision', 'handout'];
/** Short step names, the same as the step bar's (beginner-clear pass, 22 Dec 2026). */
const TITLES: Record<RequestStep, string> = {
  request: 'Request',
  program: 'What to give',
  coverage: 'Past relief',
  decision: 'Approve or decline',
  handout: 'Hand out',
};
const HANDING_OUT = ['approved', 'reserved', 'released', 'in_transit', 'delivery_recorded'];
/** An approval that can't be handed out as it stands (its program was archived or paused, or what it was based on changed). */
const HANDOUT_STOPPED = {
  archived: 'Nothing can be handed out: its program was archived. Cancel the approved relief, or have the program restored first.',
  paused: 'Nothing can be handed out until its program is resumed. The approval stays.',
  changed: 'Nothing can be handed out yet: something changed after the approval. See the note below.',
};
export interface StepView {
  key: RequestStep;
  n: number;
  title: string;
  /** done: finished; now: the step to do; later: not reached yet; skip: not needed (a declined request). */
  state: 'done' | 'now' | 'later' | 'skip';
  /** One plain line: what was done, what to do, or when it opens. */
  line: string;
  /** Edge matrix L21 (24 Dec 2026): the step is due, but someone other than this person does it (a make-up pack they asked for). */
  others?: boolean;
  /** Matrix G G1.7: the request waits on the waiting list until its date; nobody acts on it until then. */
  waiting?: boolean;
}

/**
 * The step a request is at, from its status, whether a program is chosen and whether past relief is checked; null when
 * nothing is left to do (handed out, declined or cancelled). `checked` is null while that is not known yet. `lapsed`
 * (26 Dec 2026): what was chosen changed, so it is chosen again before past relief is checked for it; or its operation ended
 * or its program was archived, so nothing is checked for it: the decision step offers another choice or the decline.
 */
export function requestNow(
  stage: string,
  mapped: boolean,
  checked: boolean | null,
  lapsed: ReturnType<typeof giveLapsed> = '',
): RequestStep | null {
  if (stage === 'requested') return 'request';
  if (stage === 'under_review') {
    if (!mapped || lapsed === 'changed') return 'program';
    return checked || lapsed === 'ended' || lapsed === 'archived' ? 'decision' : 'coverage';
  }
  // Relief plan 4.5: a waiting request waits at the decision until its next pack date.
  if (stage === 'waiting' || stage === 'make_up_pending' || stage === 'appeal_under_review') return 'decision';
  if (HANDING_OUT.includes(stage)) return 'handout';
  return null;
}

/** A declined request whose operation has ended (live test G2.8): what an appeal can still do, after the decline's line. */
const withEnded = (line: string, ended: boolean) =>
  ended
    ? line +
      (/[.!?]$/.test(line) ? ' ' : '. ') +
      'Its relief operation has ended: an appeal can keep the decline; approving needs a new request in an open operation.'
    : line;
/**
 * The five steps of one request, each with its state and one plain line (redesign A, 16 Dec 2026). The program staff
 * chose, past relief and the decision come from the decision read; without it (no program chosen yet) step 2 is next.
 * `handout` is the hand-out step's own read, once it is open. `read` is the page's own decision read: that one alone says
 * which step is next, so nothing the decision step learns closes it while someone types there. `secondYes`: whether the
 * person may approve a make-up pack that somebody else asked for; `mayDecide`: they may approve relief at all.
 */
export function requestSteps(
  detail: StaffDetail,
  decision: DecisionDetailR2 | null,
  handout: { approved: { reasons: readonly { code: string }[] } } | null = null,
  read: DecisionDetailR2 | null = decision,
  secondYes = true,
  mayDecide = true,
): StepView[] {
  const stage: string = detail.intake.stage,
    mapped = !!decision?.mapping,
    checked = decision ? decision.coverage.status === 'current' : null,
    now = requestNow(stage, mapped, checked, giveLapsed(read)),
    at = now ? ORDER.indexOf(now) : ORDER.length,
    started = detail.intake.history.find((e) => e.kind === 'under_review'),
    mapping = decision?.mapping ?? null,
    made = decision?.manual_decision ?? null,
    // Live run H1.3 (25 Dec 2026): without the decision read, what the request itself says was given and decided.
    own = detail.intake.decision ?? null,
    given = [detail.program?.label, detail.intake.item?.label].filter(Boolean).join(' · '),
    reason = made?.citizen_reason ?? own?.citizen_reason,
    // L21: a make-up pack is approved by a second person, never by the one who asked for it.
    askedByMe = stage === 'make_up_pending' && !!made?.actor?.person_id && made.actor.person_id === decision?.actor?.person_id,
    // Matrix G G2.9: an appeal whose past-relief check went stale since the decline.
    staleAppeal = stage === 'appeal_under_review' && checked === false,
    // Live test G2.8 (24 Dec 2026): the server says the request's relief operation has ended (null on an older server).
    ended = reliefOperationEnded(decision, detail.intake) === true,
    // Practice run NP2 (26 Dec 2026): never "Everything is checked" or "hold the stock" when neither can be done.
    stopped = programStopped(decision?.evaluation?.reasons),
    // The family's record, the program or its item changed since step 2 (in an appeal: on a server that opens step 2 then).
    lapse = giveLapsed(decision),
    opened = stage === 'under_review' || !!decision?.capabilities?.decline.allowed,
    changed = lapse === 'changed' && opened,
    stuck = lapse === 'stuck' && opened,
    opensOn = lapse === 'early' ? openingTime(decision!.mapping!.cycle.opens_at) : '',
    noHandout = handout?.approved.reasons.length ? programStopped(handout.approved.reasons) || 'changed' : '',
    unsettled = !!decision?.evaluation && decision.evaluation.status !== 'eligible',
    notYet = decision?.allowance?.reason_code === 'RELIEF_NOT_YET_ELIGIBLE',
    makeUpOpen = decision?.make_up_evaluation?.status === 'eligible',
    nextPack = decision?.allowance?.next_pack_date ? fmtDate(decision.allowance.next_pack_date + 'T00:00:00+08:00') : '';
  const done: Record<RequestStep, string> = {
    request: started ? 'Review started ' + dateTime(started.recorded_at) : 'Review started',
    program: mapping
      ? `${mapping.program.label} · ${mapping.line.item.label}: ${qtyUnit(mapping.line.quantity, mapping.line.item.unit.unit_code)}` +
        // An appeal keeps this step ticked: it says itself that the choice doesn't hold, not only step 4 (26 Dec 2026).
        (stage !== 'appeal_under_review' || !opened
          ? ''
          : changed
            ? '. Choose it again to approve on appeal.'
            : lapse === 'archived'
              ? '. Its program was archived: choose another one to approve on appeal.'
              : '')
      : given || 'Program chosen',
    coverage: staleAppeal ? 'Checked before the decline. Check it again to approve on appeal.' : 'Checked.',
    decision:
      stage === 'declined' || made?.kind === 'decline'
        ? withEnded('Declined' + (reason ? ': ' + reason : ''), stage === 'declined' && ended)
        : made?.line
          ? `Approved · ${qtyUnit(made.line.quantity, made.line.unit.unit_code)}`
          : detail.intake.approved_quantity && detail.intake.item
            ? `Approved · ${qtyUnit(detail.intake.approved_quantity, detail.intake.item.unit_code)}`
            : 'Approved',
    handout: stage === 'cancelled' ? 'Cancelled: the approved relief was not handed out.' : 'The family received the relief.',
  };
  const todo: Record<RequestStep, string> = {
    request: 'Read what the family asked for, then start the review.',
    program: changed
      ? 'Choose what to give again: the family’s record, the program or its item changed since.'
      : 'Choose the item and how much to give.',
    coverage: 'Did this family already get relief in this operation?',
    decision:
      stage === 'waiting'
        ? `On the waiting list until ${detail.intake.eligible_from ? fmtDate(detail.intake.eligible_from + 'T00:00:00+08:00') : 'its next pack date'}. It comes back to To review by itself.`
        : askedByMe
          ? 'You asked for this make-up pack, so someone else approves it. It can’t be handed out until then.'
          : stage === 'make_up_pending'
            ? secondYes
              ? 'A make-up pack waits for a second approval. Approve or refuse it; the person who asked for it can’t.'
              : 'A make-up pack waits for a second approval. It can’t be handed out until then.'
            : stage === 'appeal_under_review'
              ? ended
                ? 'The family appealed the decline. ' + ENDED_OPERATION_LINE
                : stopped === 'archived'
                  ? 'The family appealed the decline, and its program was archived. Keep the decline, or choose another program to approve it.'
                  : stopped === 'paused'
                    ? 'The family appealed the decline, and its program is paused. Keep the decline, or wait until the program is resumed to approve it.'
                    : changed
                      ? 'The family appealed the decline. To approve on appeal, choose what to give again in step 2 first; to keep the decline, give the reason.'
                      : stuck
                        ? 'The family appealed the decline. Nothing can be given from the choice in step 2 yet: what may be in the way is said below.'
                        : staleAppeal
                          ? 'The family appealed the decline. To approve on appeal, check past relief again first; to keep the decline, give the reason.'
                          : notYet
                            ? `The family appealed the decline. Its next pack date${nextPack ? ' (' + nextPack + ')' : ''} hasn’t come: ` +
                              (makeUpOpen
                                ? 'send a make-up pack for a second approval, or keep the decline with a reason.'
                                : closesBeforeNextPack(decision)
                                  ? 'keep the decline with a reason. Its relief operation closes before that day, so approving needs a new request in an open operation.'
                                  : 'keep the decline with a reason, or approve it from that day.')
                            : 'The family appealed the decline. Look at the request again, then approve or decline it.'
              : // Matrix G G1.5n: one instruction. The next pack date alone stops the pack: the waiting list, not "not eligible".
                ended
                ? 'Its relief operation has ended. Choose one that is running now in step 2, or decline the request if there is none.'
                : stopped === 'archived'
                  ? 'Its program was archived. Choose another program in step 2, or decline the request.'
                  : stopped === 'paused'
                    ? 'Its program is paused. Wait until it is resumed, or choose another program in step 2.'
                    : changed
                      ? 'The family’s record, the program or its item changed. Choose what to give again in step 2, then decide.'
                      : opensOn
                        ? `Its relief operation opens on ${opensOn}. Decide it from then, or choose another operation in step 2.`
                        : stuck
                          ? 'Nothing can be given from the choice in step 2 yet. What may be in the way is said below.'
                          : notYet
                            ? `Not yet: the family's next pack date${nextPack ? ' (' + nextPack + ')' : ''} hasn't come. Put it on the waiting list${makeUpOpen ? ', give a make-up pack' : ''}, or decline it.`
                            : decision?.evaluation?.status === 'ineligible'
                              ? 'Not eligible in this operation. Decline it, or choose another operation in step 2.'
                              : unsettled
                                ? 'It can’t be approved yet. Eligibility below says what is still needed.'
                                : 'Everything is checked. Approve or decline the request.',
    handout:
      noHandout && (stage === 'approved' || stage === 'reserved')
        ? HANDOUT_STOPPED[noHandout]
        : stage === 'reserved'
          ? 'Stock is held. Next: release it from the warehouse.'
          : stage === 'released' || stage === 'in_transit'
            ? 'Released. Next: record what the family received.'
            : stage === 'delivery_recorded'
              ? 'Delivered. Next: record what the family received.'
              : 'On hand-out day: hold the stock, release it, and record what the family got.',
  };
  const wait: Record<RequestStep, string> = {
    request: '',
    program: 'Opens once the review starts.',
    coverage: 'Opens once what to give is chosen.',
    decision: 'Opens once past relief is checked.',
    handout: 'Opens once the request is approved.',
  };
  return ORDER.map((key, i) => {
    // Edge matrix L22 (24 Dec 2026): a cancelled request was never handed out, so step 5 is not ticked.
    // Past relief is not ticked either when it was left out, because nothing can be given from the choice (26 Dec 2026).
    const unasked = key === 'coverage' && stage === 'under_review' && now === 'decision' && !checked,
      state: StepView['state'] =
        unasked || ((stage === 'declined' || stage === 'cancelled') && key === 'handout')
          ? 'skip'
          : i < at
            ? 'done'
            : i === at
              ? 'now'
              : 'later';
    // 28 Dec 2026: "Your turn" stood above a request that this person can only read. Handing out needs other rights: its step says it.
    const reads = state === 'now' && key !== 'handout' && stage !== 'waiting' && !mayDecide,
      others = reads || (state === 'now' && key === 'decision' && (askedByMe || (stage === 'make_up_pending' && !secondYes)));
    return {
      key,
      n: i + 1,
      title: TITLES[key],
      state,
      line:
        state === 'done'
          ? done[key]
          : state === 'now'
            ? reads
              ? 'You can read this request, but not decide it.'
              : todo[key]
            : state === 'skip'
              ? unasked
                ? 'Not needed now: nothing can be given from the choice in step 2.'
                : stage === 'cancelled'
                  ? done.handout
                  : 'Not needed: the request was declined.'
              : wait[key],
      ...(others ? { others: true } : {}),
      ...(state === 'now' && key === 'decision' && stage === 'waiting' ? { waiting: true } : {}),
    };
  });
}

/**
 * Relief requests (redesign A, owner's pick, 16 Dec 2026): one page per family request. The list of requests is on
 * the left; the family's page on the right shows the five steps one under the other. Finished steps fold into one
 * line, the step to do is open, and later steps wait their turn. Saving a step opens the next one on the same page.
 * Each step's address (`needs/:id/assessment`, `/coverage`, `/decision`, `/physical`) opens this page at that step.
 */
@Component({
  selector: 'app-relief-intakes',
  imports: [
    WhoCanNote,
    ManilaPipe,
    FormsModule,
    RouterLink,
    ChipRow,
    Icon,
    ReliefTabs,
    ReliefOperationPage,
    ReliefCoveragePage,
    ReliefDecisionPage,
    ReliefPhysicalPage,
    RowOpen,
    CursorPager,
    BackLink,
    NotHere,
    ReliefRefused,
    ReliefStepRecord,
  ],
  templateUrl: './relief-intakes.html',
  styleUrl: './relief-intakes.css',
  providers: [TypedParts],
})
export class ReliefIntakesPage {
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly coverageApi = inject(ReliefCoverageApi);
  private readonly current = inject(CurrentRound);
  private readonly parts = inject(TypedParts);
  /** What was entered on the open step (what to give, past relief, the hand-out) isn't lost to a link or Back unasked. */
  readonly typed = typedWork({
    read: () => ({ steps: this.parts.read() }),
    ask: 'What you entered on this request isn’t saved. Leave it and discard what you entered?',
  });
  /** "1 pack", "2 packs" (core/relief-qty). */
  protected readonly qtyUnit = qtyUnit;
  protected readonly familyTitle = familyTitle;
  private readonly params = toSignal(this.route.paramMap);
  private readonly queryParams = toSignal(this.route.queryParamMap);
  /**
   * FI-13: opened from Hand out's Ready to hand out list (?from=handout, with the Approved list). The finished family then
   * ends on "Next ready family" and "Back to Hand out", not on the review queue.
   */
  readonly fromHandout = computed(() => this.queryParams()?.get('from') === 'handout');
  private readonly storage = {
    getItem: (key: string) => sessionStorage.getItem(key),
    setItem: (key: string, value: string) => sessionStorage.setItem(key, value),
    removeItem: (key: string) => sessionStorage.removeItem(key),
  };
  /** The request that is open on the right. */
  readonly model = new ReliefIntakeAssessmentModel(inject(ReliefIntakeApi), this.storage, this.config.baseUrl ?? 'unconfigured');
  /** The list of requests on the left. */
  readonly list = new ReliefIntakeAssessmentModel(inject(ReliefIntakeApi), this.storage, this.config.baseUrl ?? 'unconfigured');
  readonly enabled = this.config.mode === 'api' && !!this.config.baseUrl;
  readonly id = computed(() => this.params()?.get('id') ?? '');
  /** The step named in the address, if any. */
  readonly stepParam = computed<RequestStep | null>(() => STEP_BY_PATH[this.params()?.get('step') ?? ''] ?? null);
  /** Matrix G (24 Dec 2026): a step address this page doesn't know (`needs/:id/bogus`): "That step is not here". */
  readonly badStep = computed(() => !!this.params()?.get('step') && !this.stepParam());
  readonly actual = computed(
    () => !!this.access.signedIn() && this.access.signedIn()?.id === this.access.current().id && !this.access.viewingAs(),
  );
  readonly canView = computed(
    () =>
      this.actual() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  /** Flow 3 (16 Dec 2026): someone who manages permissions (the Super Admin) can give themselves a review assignment. */
  readonly canAssign = computed(
    () =>
      this.actual() &&
      (can(this.access.current(), 'access', 'Permissions', 'Grant') || can(this.access.current(), 'access', 'Permissions', 'Revoke')),
  );
  readonly canReview = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Approve relief'));
  /** What the server says about this request counts too: "you can't decide it" never stands above a form that is open. */
  private readonly mayDecide = computed(() => {
    const caps = this.decisionNow()?.capabilities;
    return this.canReview() || !!caps?.approve.allowed || !!caps?.decline.allowed;
  });
  /** The second yes for a make-up pack asks for both rights, as the server does. */
  private readonly secondYes = computed(
    () => this.canReview() && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Approve make-up packs'),
  );
  /** The review assignment check comes from whichever read finished first: the list or the open request. */
  readonly context = computed(() => this.list.context() ?? this.model.context());
  readonly hasOverall = computed(
    () => this.list.context()?.assignments.some((assignment) => assignment.scope.kind === 'tulong_overall') ?? false,
  );
  /** The programs the person reviews, from their assignments (every Tulong program, for the Super Admin). */
  private readonly assignedPrograms = computed(() => {
    const programs = new Map<string, string>();
    for (const assignment of this.list.context()?.assignments ?? [])
      if (assignment.scope.kind === 'program') programs.set(assignment.scope.program.key, assignment.scope.program.label);
    return [...programs].map(([key, label]) => ({ key, label }));
  });
  /** Program keys with a published relief rule, once read; null until then (owner, 17 Dec 2026). */
  private readonly reliefKeys = signal<Set<string> | null>(null);
  /**
   * The program filter: only programs that give relief (residents can ask only for those), plus any program a listed
   * request already has. Every other Tulong program (AICS, TESDA, PWD…) is not a relief program and is left out.
   */
  readonly programs = computed(() => {
    const keys = this.reliefKeys(),
      listed = new Set(
        this.rows()
          .map((r) => r.program?.key)
          .filter((k): k is string => !!k),
      );
    // Until the relief rules are read, no program is offered, so Tulong programs never flash in the filter.
    return keys ? this.assignedPrograms().filter((p) => keys.has(p.key) || listed.has(p.key)) : [];
  });
  readonly pendingElsewhere = computed(() => !!this.model.pending() && this.model.pending()!.intake_id !== this.id());
  /** The last list and request shown, kept on screen while a fresh copy loads after a save. */
  private readonly lastPage = signal<StaffQueue | null>(null);
  private readonly lastDetail = signal<StaffDetail | null>(null);
  readonly rows = computed(() => (this.list.page() ?? this.lastPage())?.items ?? []);
  /** When the rows shown were read, and why the list couldn't be read again (P3-7, 26 Dec 2026). */
  private readonly listAt = signal('');
  readonly listFailure = computed(
    () => this.list.error() && this.list.error() + (!this.list.page() && this.lastPage() ? shownFrom(this.listAt()) : ''),
  );
  private readonly sideRows = viewChild<ElementRef<HTMLElement>>('sideRows');
  /** Requests by operation (22 Dec 2026): the Operation column shows when the server names each request's operation. */
  readonly opOn = computed(() => this.rows().some((r) => r.operation !== undefined));
  /** Live test M11 (24 Dec 2026): the barangay chosen at the top, by name; '' for every barangay. */
  private readonly scopeBarangay = computed(() => {
    const f = this.access.scopeFilter?.() ?? 'ALL';
    return f && f !== 'ALL' ? f : '';
  });
  /**
   * M11: the server listed only the chosen barangay's requests. It sent the barangay and wasn't refused, and its rows name
   * each family's barangay (a server that ignores the filter names none); with no rows, once this server has named one.
   * Otherwise the banner keeps "Whole town".
   */
  readonly scopeApplied = computed(() => {
    if (!this.scopeBarangay() || this.list.barangayRefused() || this.list.barangay() !== this.scopeBarangay()) return false;
    const items = (this.list.page() ?? this.lastPage())?.items;
    if (!items) return false;
    return items.length ? items.every((r) => typeof r.family.barangay === 'string') : this.list.familiesNamed();
  });
  /** M11: the family's barangay under its name in the list, on a server that sends it. */
  familyPlace(family: StaffQueue['items'][number]['family']) {
    return family.barangay ? barangayName(family.barangay) : '';
  }
  /** G1.8: bumped when what step 2 saved for a request is read, so its row's Relief cell says it at once. */
  private readonly giveRead = signal(0);
  private readonly reliefCells = computed(() => {
    this.giveRead();
    return new Map(this.rows().map((r) => [r.intake.id, reliefCell(r)]));
  });
  /** A row's Relief cell (matrix G G1.8): never "Not chosen yet" once step 2 has saved what to give. */
  cell(row: StaffQueue['items'][number]) {
    return this.reliefCells().get(row.intake.id) ?? reliefCell(row);
  }
  readonly nextCursor = computed(() => this.list.page()?.next_cursor ?? null);
  /** The list's page (Previous and Next over the server's pages, plan 8.4), and the cursor that opens each page. */
  readonly pageNo = signal(0);
  private cursors: (string | undefined)[] = [undefined];
  /**
   * Relief plan B7 (18 Dec 2026): "Open the next request" opens the request after this one in the list as it is filtered,
   * never this one. After the last, the first other request; with no other request, none.
   */
  readonly nextRequest = computed(() => {
    const rows = this.rows(),
      id = this.id(),
      at = rows.findIndex((r) => r.intake.id === id),
      after = at >= 0 ? rows.slice(at + 1).find((r) => r.intake.id !== id) : undefined;
    return (after ?? rows.find((r) => r.intake.id !== id))?.intake.id ?? null;
  });
  /** 30 Dec 2026: nobody else is waiting only once the list was read; '' when there is a next request. */
  noNext(none: string): string {
    if (this.nextRequest()) return '';
    if (this.list.page() ?? this.lastPage()) return none;
    if (this.list.busy()) return 'Looking for the next one…';
    return this.list.error() ? 'The list couldn’t be read, so others may be waiting.' : '';
  }
  nextPage() {
    const c = this.nextCursor();
    if (!c || this.list.busy()) return;
    // Edge matrix O14 (25 Dec 2026): a search typed without Enter is applied, from its first page; there is no Apply button.
    if (this.list.filtersChanged()) return this.search();
    this.cursors[this.pageNo() + 1] = c;
    this.pageNo.update((n) => n + 1);
    void this.list.loadQueue(c);
  }
  prevPage() {
    if (!this.pageNo() || this.list.busy()) return;
    if (this.list.filtersChanged()) return this.search();
    this.pageNo.update((n) => n - 1);
    void this.list.loadQueue(this.cursors[this.pageNo()]);
  }
  /** Reads the list again from its first page. */
  private firstPage() {
    this.pageNo.set(0);
    this.cursors = [undefined];
    return this.list.loadQueue();
  }
  readonly detail = computed(() => {
    const d = this.model.detail() ?? this.lastDetail();
    return d && d.intake.id === this.id() ? d : null;
  });
  /** The hand-out step, while it is open: it reads the request for itself. */
  private readonly handout = viewChild(ReliefPhysicalPage);
  /**
   * How far the request is. A hand-over that stopped half way (25 Dec 2026) keeps why on the hand-out step, so this page
   * is not read again; the step's own copy counts while it is as new or newer.
   */
  readonly stageNow = computed(() => {
    const own = this.detail()?.intake,
      step = this.handout()?.model.context()?.intake;
    if (!own) return null;
    return step && step.id === own.id && !(own.version > step.version) ? step.stage : own.stage;
  });
  /** The decision step, while it is open: it reads the request for itself. */
  private readonly deciding = viewChild(ReliefDecisionPage);
  /** What that step was last told; kept once it closes, because its own button leads to step 2 (26 Dec 2026). */
  private readonly told = signal<DecisionDetailR2 | null>(null);
  /**
   * The decision read, with what the open decision step was told since (its program archived meanwhile), so the step's
   * line never says the opposite of the step. Where the request stands still comes from this page's own read: nothing
   * closes the step while someone types in it.
   */
  private readonly decisionNow = computed(() => {
    const read = this.decision(),
      own = this.told(),
      d = this.detail();
    if (!read || !d || read.intake.id !== d.intake.id) return null;
    return own && own.intake.id === d.intake.id && own.intake.stage === d.intake.stage && own.server_time > read.server_time
      ? {
          ...read,
          operation: own.operation,
          identity: own.identity,
          evaluation: own.evaluation,
          allowance: own.allowance,
          make_up_evaluation: own.make_up_evaluation,
          capabilities: own.capabilities,
          server_time: own.server_time,
        }
      : read;
  });
  /** The hand-out step's read of this request, while the step is open. */
  private readonly handoutRead = computed(() => {
    const c = this.handout()?.model.context();
    return c && c.intake.id === this.detail()?.intake.id ? c : null;
  });
  /** The decision read: the program, past relief and decision of the open request, for the finished steps' lines. */
  readonly decision = signal<DecisionDetailR2 | null>(null);
  /** The request whose decision read has finished, found or not. */
  readonly decisionFor = signal('');
  /** The decision read failed for another reason than a missing program: the steps may be behind. */
  readonly decisionError = signal(false);
  /** The server refused the decision read because of the person's access: its code and words (null when it didn't). */
  readonly decisionRefused = signal<{ code: string; message: string } | null>(null);
  readonly ready = computed(() => {
    const d = this.detail();
    return !!d && !this.onward() && (d.intake.stage === 'requested' || this.decisionFor() === d.intake.id);
  });
  /** An appeal whose What to give was just saved again (its request's id), until its next step opens: see `moved`. */
  private readonly onward = signal('');
  /** The request whose What to give was just saved here (28 Dec 2026): that press also checks past relief. */
  private readonly justChosen = signal('');
  /** Past relief is checked with the choice when the family is verified; one that isn't is looked at on its own step first. */
  readonly pastAtOnce = computed(() => {
    const d = this.detail(),
      read = this.decision();
    return (
      !!d &&
      this.justChosen() === d.intake.id &&
      d.intake.stage === 'under_review' &&
      read?.intake.id === d.intake.id &&
      read.identity?.status === 'current'
    );
  });
  /** The request whose past-relief check, saved in this visit, found nothing. */
  readonly foundNone = signal('');
  readonly steps = computed(() => {
    const d = this.detail();
    if (!d || !this.ready()) return [];
    const stage = this.stageNow(),
      // Only while the hand-out goes on: once it has ended, the step stays open until this page is read again.
      at = stage && stage !== d.intake.stage && HANDING_OUT.includes(stage) ? { ...d, intake: { ...d.intake, stage } } : d;
    const read = this.decision();
    const all = requestSteps(
      at,
      this.decisionNow(),
      this.handoutRead(),
      read?.intake.id === d.intake.id ? read : null,
      this.secondYes(),
      this.mayDecide(),
    );
    // What the check just found, so it is on the page beside the decision without opening the step again.
    const none = this.foundNone() === d.intake.id,
      held = this.unconfirmed();
    return all.map((s) =>
      none && s.key === 'coverage' && s.state === 'done' && s.line === 'Checked.'
        ? { ...s, line: 'Checked: no relief found for this family in this operation.' }
        : s.key === held && (s.state === 'later' || s.state === 'skip')
          ? { ...s, line: 'Open because your last save here was not confirmed.' }
          : s,
    );
  });
  /**
   * 30 Dec 2026: the step named in the address, when this tab holds a save of it for this request that it could not confirm.
   * Read once for the address, so that the step stays open after the check and its answer can be read.
   */
  private readonly unconfirmed = computed<'coverage' | 'decision' | null>(() => {
    const id = this.id(),
      step = this.stepParam(),
      person = this.access.current().id;
    if (!this.enabled || !id || (step !== 'coverage' && step !== 'decision')) return null;
    return unconfirmedStep(sessionStorage, this.config.baseUrl ?? 'unconfigured', person, id, step) ? step : null;
  });
  /** Why What to give is chosen again ('' while it stands): step 2 then opens on its form, with the reason above it. */
  readonly lapsed = computed(() => {
    const why = giveLapsed(this.decisionNow());
    return why === 'early' || why === 'stuck' ? '' : why;
  });
  /** The step that is open: the one named in the address when it is done, due or holds an unconfirmed save, else the step to do now. */
  readonly open = computed<RequestStep | null>(() => {
    const steps = this.steps(),
      asked = steps.find((s) => s.key === this.stepParam());
    if (asked && (asked.state === 'done' || asked.state === 'now' || asked.key === this.unconfirmed())) return asked.key;
    return steps.find((s) => s.state === 'now')?.key ?? null;
  });
  /**
   * Live run H1.3 and H1.4 (25 Dec 2026): a finished step that its own page can't open reads as a record of what was
   * chosen or decided. The server opens What to give only while the request is under review, and past relief and the
   * decision only when it sent the decision read. 26 Dec 2026: a newer server also opens What to give in an appeal whose
   * choice no longer holds, the one that then takes Keep the decline (an ended operation can't be told apart, so it stays);
   * and once it was chosen again there, a wrong choice can still be corrected.
   */
  readonly record = computed<RecordStep | null>(() => {
    const d = this.detail(),
      step = this.open();
    if (!d || step === this.unconfirmed() || this.steps().find((s) => s.key === step)?.state !== 'done') return null;
    if (step === 'program') {
      const read = this.decisionNow(),
        lapsed = ['archived', 'changed', 'stuck'].includes(giveLapsed(read)) && !!read?.capabilities?.decline.allowed,
        chosenAgain = Date.parse(read?.mapping?.recorded_at ?? '') > Date.parse(read?.appeal?.sent_at ?? '');
      return d.intake.stage === 'under_review' || (d.intake.stage === 'appeal_under_review' && (lapsed || chosenAgain)) ? null : step;
    }
    if (step !== 'coverage' && step !== 'decision') return null;
    return this.decision()?.intake.id === d.intake.id ? null : step;
  });
  /** The refusal is said once: above the steps, unless the open step's own page is saying it. */
  readonly refusedAbove = computed(() => {
    const step = this.open();
    return !!this.decisionRefused() && (!!this.record() || (step !== 'coverage' && step !== 'decision'));
  });
  readonly finished = computed(() => this.steps().length > 0 && !this.steps().some((s) => s.state === 'now'));
  /**
   * FI-11 (24 Dec 2026): once the reviewer's part is done (approved, on the waiting list, or a make-up pack waiting for a
   * second person) the page says so and offers the next request, so a long queue never stops on a finished family.
   */
  readonly decidedCard = computed<{ title: string; line: string } | null>(() => {
    const d = this.detail();
    if (!d || !this.ready() || this.finished() || !this.model.detail()) return null;
    const stage: string = this.stageNow() ?? '';
    // Its hand-out can't go on (program archived or paused, or a change since): the step below says why and what to do.
    if (stage === 'approved' && this.handoutRead()?.approved.reasons.length)
      return {
        title: 'Approved',
        line: "The family's app shows Approved, but nothing can be handed out as it stands. See the step below.",
      };
    if (stage === 'approved')
      return { title: 'Approved', line: "The family's app shows Approved. On hand-out day, scan their relief QR on Hand out." };
    if (stage === 'waiting') {
      const on = d.intake.eligible_from ? fmtDate(d.intake.eligible_from + 'T00:00:00+08:00') : 'its next pack date';
      return { title: 'On the waiting list', line: `It comes back to To review on ${on}. The family's app shows Waiting.` };
    }
    // The second person's own turn: the step above says "Your turn", so nothing here says that someone else does it.
    if (stage === 'make_up_pending' && this.steps().some((s) => s.state === 'now' && s.others))
      return {
        title: 'Waiting for a second approval',
        line: 'Someone with Approve make-up packs approves it. The family sees Under review.',
      };
    return null;
  });
  /**
   * FI-11: the list's filter in the address (?stage=, ?program=), so a reload or a shared link keeps the queue's place. The
   * family searched for is a name, so it stays out of the address (`core/list-search.ts`).
   */
  readonly listQuery = computed(() => {
    const f = this.list.applied();
    return {
      ...(f.stage ? { stage: f.stage } : {}),
      ...(f.program ? { program: f.program } : {}),
      ...(f.cycle ? { cycle_id: f.cycle } : {}),
      ...(this.fromHandout() ? { from: 'handout' } : {}),
    };
  });
  private decisionEpoch = 0;
  /** The family search in use: from an older link once, then what was typed. Back brings it back, from memory. */
  private readonly searched = signal((this.route.snapshot.queryParamMap.get('q') ?? '').trim().slice(0, 100));
  constructor() {
    keepSearch('relief-requests', this.searched, (words) => this.searched.set(words));
    keepInAddress(() => ({ q: null }));
    effect(() => {
      const allowed = this.canView(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.list.destroy();
        this.lastPage.set(null);
        // Live test M11: the list follows the barangay chosen at the top, on a server that takes it.
        this.list.barangay.set(this.scopeBarangay());
        // Relief plan 5.2: an Overview card opens the list on its chip (?stage=approved, ?stage=given_out). Matrix G Q9:
        // the filter goes in with the first read (the read used to reset it, so every link opened on To review).
        if (allowed && this.enabled) void this.list.initialize(this.access.current().id, undefined, this.urlFilter());
      });
    });
    effect(() => {
      const allowed = this.canView(),
        id = this.id(),
        binding = JSON.stringify([this.access.signedIn(), this.access.current(), this.access.viewingAs(), this.access.scopeFilter()]);
      untracked(() => {
        void binding;
        this.model.destroy();
        this.decision.set(null);
        this.decisionFor.set('');
        this.told.set(null);
        this.onward.set('');
        if (allowed && this.enabled && id) void this.model.initialize(this.access.current().id, id);
      });
    });
    effect(() => {
      const c = this.deciding()?.model.context();
      if (c) untracked(() => this.told.set(c));
    });
    // The decision read after that save says whether past relief is still to be checked for the new choice.
    effect(() => {
      const id = this.onward();
      if (!id || (this.decisionFor() !== id && this.id() === id)) return;
      untracked(() => {
        const read = this.decision(),
          check = read?.intake.id === id && read.coverage.status !== 'current';
        if (this.id() !== id) return this.onward.set('');
        void this.router
          .navigate(this.stepLink(check ? 'coverage' : null), { replaceUrl: true, queryParams: this.listQuery() })
          .finally(() => this.onward.set(''));
      });
    });
    effect(() => {
      const page = this.list.page();
      if (page)
        untracked(() => {
          this.lastPage.set(page);
          this.listAt.set(new Date().toISOString());
        });
    });
    // The list beside an open request scrolls inside its card (live run H1.15): the open request's row is brought into it.
    afterRenderEffect(() => {
      const box = this.sideRows()?.nativeElement;
      if (!box || !this.id() || !this.rows().length) return;
      const on = box.querySelector('.row.on');
      if (!on) return;
      const b = box.getBoundingClientRect(),
        r = on.getBoundingClientRect();
      if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    });
    effect(() => {
      const detail = this.model.detail();
      if (!detail) return;
      untracked(() => {
        this.lastDetail.set(detail);
        void this.loadDecision(detail);
      });
    });
    // Matrix G G2.10 (24 Dec 2026): which programs give relief comes from the relief pages' one shared read of the
    // programs the person can open and their rules (CurrentRound, read once per session), not from a second read of every
    // program's rules each time the request page or its list changes.
    effect(() => {
      const programs = this.assignedPrograms(),
        read = this.current.rows() !== null,
        summaries = this.current.summaries();
      untracked(() => {
        if (!programs.length || !this.enabled) return;
        if (!read) {
          void this.current.load();
          return;
        }
        const keys = new Set(programs.map((p) => p.key));
        this.reliefKeys.set(new Set(handOutPrograms(summaries.filter((p) => keys.has(p.key))).map((p) => p.key)));
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.decisionEpoch++;
      this.model.destroy();
      this.list.destroy();
    });
  }
  /**
   * Reads the program staff chose, past relief and the decision of a request under review or later; the steps wait for
   * it. With no program chosen yet the read is refused, and step 2 is the one to do.
   */
  private async loadDecision(detail: StaffDetail) {
    const epoch = ++this.decisionEpoch,
      id = detail.intake.id;
    this.decisionError.set(false);
    this.decisionRefused.set(null);
    if (detail.intake.stage === 'requested') {
      this.decision.set(null);
      this.decisionFor.set(id);
      return;
    }
    try {
      const decision = await this.coverageApi.decision(id);
      if (epoch === this.decisionEpoch) this.decision.set(decision);
      const m = decision?.mapping;
      if (m) {
        rememberGive(id, `${m.line.item.label} · ${qtyUnit(m.line.quantity, m.line.item.unit.unit_code)}`);
        this.giveRead.update((n) => n + 1);
      }
    } catch (error) {
      if (epoch === this.decisionEpoch) {
        this.decision.set(null);
        if (error instanceof ApiError && isRefused(error)) this.decisionRefused.set({ code: error.code, message: describeError(error) });
        else if (!needsProgram(error)) this.decisionError.set(true);
      }
    } finally {
      if (epoch === this.decisionEpoch) this.decisionFor.set(id);
    }
  }
  /**
   * The list's filter named in the address; a stage the list has no chip for is left out, and so is no stage at all (To
   * review's chip has the empty key, but an address without ?stage= names nothing).
   */
  private urlFilter(): Partial<AssessmentFilter> {
    const q = this.route.snapshot.queryParamMap,
      stage = q.get('stage') ?? '',
      program = q.get('program') ?? '',
      query = this.searched(),
      cycle = q.get('cycle_id') ?? '';
    return {
      ...(stage && this.stageChips.some((c) => c.key === stage) ? { stage: stage as AssessmentFilter['stage'] } : {}),
      ...(program ? { program } : {}),
      ...(query ? { query } : {}),
      // FI-32: an operation's Requests button opens its own requests.
      ...(/^[0-9a-f-]{36}$/i.test(cycle) ? { cycle } : {}),
    };
  }
  /** FI-11: writes the list's filter into the address without a new history entry; the search is kept in memory. */
  private syncUrl() {
    const f = this.list.filter();
    this.searched.set(f.query.trim());
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { stage: f.stage || null, program: f.program || null, q: null, cycle_id: f.cycle || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  /** To review is the work queue; the others are the records of every submitted request (owner, 17 Dec 2026). */
  readonly stageChips: { key: AssessmentFilter['stage']; label: string }[] = [
    { key: '', label: 'To review' },
    // Relief plan 5.3 (D1): requests from families who can't get their next pack yet.
    { key: 'waiting', label: 'Waiting' },
    { key: 'approved', label: 'Approved' },
    { key: 'given_out', label: 'Handed out' },
    { key: 'closed', label: 'Declined' },
    { key: 'all', label: 'All' },
  ];
  /** Live run X6 (25 Dec 2026): the list follows the name as it is typed, after a short pause; Enter is not needed. */
  private readonly searchBox = searchWhenIdle(
    () => this.list.busy(),
    () => {
      if (this.list.filtersChanged()) this.search();
    },
  );
  setFilter(key: keyof AssessmentFilter, value: string) {
    if (key !== 'query' && this.list.busy()) return;
    this.list.filter.update((filter) => ({ ...filter, [key]: value }));
    if (key === 'query') this.searchBox.typed(value);
    else {
      this.syncUrl();
      void this.firstPage();
    }
  }
  search() {
    this.syncUrl();
    void this.firstPage();
  }
  /** FI-11: after a save the list is read again at the page the reviewer was on, not from page 1. */
  private samePage() {
    if (this.list.filtersChanged()) {
      this.syncUrl();
      return this.firstPage();
    }
    return this.list.loadQueue(this.cursors[this.pageNo()]);
  }
  /** The list's Refresh button: reads it again from its first page, keeping the filter. */
  refreshList() {
    if (!this.list.busy()) void this.firstPage();
  }
  private readonly assignments = inject(ReliefIntakeAssignmentApi);
  readonly starting = signal(false);
  readonly startError = signal('');
  /** Owner (17 Dec 2026): one press makes the person a reviewer for all of Tulong, and the list is read again. */
  async startReviewing() {
    if (this.starting()) return;
    this.starting.set(true);
    this.startError.set('');
    try {
      await startReviewing(this.assignments, this.access.current().id);
      this.toasts.success('You can review relief requests now.');
      this.refresh();
    } catch (e) {
      this.startError.set(describeError(e));
    } finally {
      this.starting.set(false);
    }
  }
  /** Reloads the open request (or the list, when none is open). */
  /**
   * 30 Dec 2026: the message has its own button further down (Check if it was saved, Start the review) or the card's
   * Reload, so a second one that only reads the page again would lead in a circle.
   */
  ownButton() {
    return !!this.model.detail() || (!!this.model.pending() && !this.model.sending() && !this.pendingElsewhere());
  }
  refresh() {
    if (!this.canView() || !this.enabled) return;
    if (this.id()) this.decisionFor.set('');
    if (this.id()) void this.model.initialize(this.access.current().id, this.id());
    else void this.list.initialize(this.access.current().id, undefined, this.list.filter());
  }
  /**
   * A step was saved: read the request again and open the step to do next. The list is read again too, since an
   * approved or declined request leaves it. An appeal stays at the decision, but its approval needs past relief checked for
   * what was just chosen again, so that step opens, not the decision with a button to it (26 Dec 2026).
   */
  async moved(from: RequestStep | null = null) {
    if (!this.canView() || !this.enabled || !this.id()) return;
    const id = this.id();
    // It was saved, so opening the next step has nothing to ask about.
    this.typed.settled();
    this.justChosen.set(from === 'program' ? id : '');
    if (from === 'program') this.foundNone.set('');
    // Matrix G G2.5 / G1.3: the steps wait for the fresh request and its decision, so a saved step never reads as still
    // to do (the old copy said "Your turn" for a few seconds after Keep the decline or Save what to give).
    this.decisionFor.set('');
    await this.model.initialize(this.access.current().id, id);
    if (this.id() !== id) return;
    if (from === 'program' && this.detail()?.intake.stage === 'appeal_under_review') this.onward.set(id);
    else if (this.stepParam() || this.badStep()) void this.router.navigate([BASE, id], { replaceUrl: true, queryParams: this.listQuery() });
    void this.samePage();
  }
  /**
   * Live test G1.7 (24 Dec 2026): a request taken off the waiting list is in To review again. A list on the Waiting chip
   * turns to To review, where the request now is; the read that follows (`moved`) starts from its first page.
   */
  backInReview() {
    if (this.list.filter().stage !== 'waiting') return;
    this.list.filter.update((f) => ({ ...f, stage: '' }));
    this.pageNo.set(0);
    this.cursors = [undefined];
    this.syncUrl();
  }
  /**
   * FI-12 (24 Dec 2026): one press starts the review; the approval keeps one tick, on the decision. The family's words
   * are on the card above the button.
   */
  start() {
    if (this.canReview() && this.model.canStart()) void this.model.start().then(() => this.afterStart());
  }
  private afterStart() {
    if (!this.model.original()) return;
    this.toasts.success('Review started. Next: choose what to give.');
    void this.firstPage();
  }
  recover() {
    if (!this.pendingElsewhere()) void this.model.recover().then((saved) => this.afterCheck(saved));
  }
  /** Checking clears the list with everything else, so it is read again; the corner says what became of the start. */
  private afterCheck(saved: boolean) {
    if (saved) this.toasts.success('The review was started. Next: choose what to give.');
    else if (this.model.pending()) return;
    void this.firstPage();
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  /** Where a step's View and Close buttons lead. */
  stepLink(step: RequestStep | null) {
    return step ? [BASE, this.id(), STEP_PATHS[step]] : [BASE, this.id()];
  }
  assessmentActor(detail: StaffDetail) {
    return detail.assessment?.acting_person_id === this.access.current().id
      ? this.access.current().name + ' (this account)'
      : 'Assigned staff account';
  }
  readonly stageLabel = distributionPhaseLabel;
  readonly tone = reliefStageTone;
  readonly appWord = reliefAppWord;
  /** The family's members in one line, the head marked. */
  members(detail: StaffDetail) {
    return detail.family.members.map((m) => m.name + (m.is_head ? ' (head)' : '')).join(', ');
  }
  /** When the family sent the request: its Requested entry in the history. */
  sentAt(intake: StaffDetail['intake']) {
    const sent = intake.history.find((e) => e.kind === 'requested');
    return sent ? dateTime(sent.recorded_at) : 'Not recorded';
  }
  /** A list row's short status, in the words every relief tab uses (22 Dec 2026). */
  rowStatus(stage: string, eligibleFrom?: string | null) {
    if (stage === 'waiting' && eligibleFrom) return 'Waiting · from ' + fmtDate(eligibleFrom + 'T00:00:00+08:00');
    return this.stageLabel(stage as never);
  }
  historyLabel(kind: string) {
    return (
      ({ draft: 'Draft saved', requested: 'Request sent', under_review: 'Review started' } as Record<string, string>)[kind] ??
      this.stageLabel(kind as never)
    );
  }
  /** A server reason in plain words, chosen by its code. */
  readonly text = reasonText;
  /** Why the request's later steps are not shown yet, by status (the server's own wording is not shown). */
  dependencyText(status: StaffDetail['intake']['dependency']['status']) {
    return {
      available: '',
      needs_configuration: "This program's allowance is not set up yet.",
      needs_verification: 'The hand-out records for this request are still being checked.',
    }[status];
  }
}
