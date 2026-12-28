import { plainAllowance, plainQty, qtyUnit } from '../core/relief-qty';
import { familyTitle } from '../core/relief-family';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { ManilaPipe, fmtDate } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { exactDecimalEquivalent, exactDecimalValid } from '../core/relief-stock-api';
import { distributionPhaseLabel } from '../core/relief-distribution-view';
import type { DecisionDetailR2 } from '../core/relief-coverage-extension';
import { MAKE_UP_REASONS, type Decide, type MakeUpReason } from '../core/relief-coverage-types';
import { decisionBasis, decisionBasisChanges, decisionOpen, RELIEF_NOTE_MAX } from '../core/relief-decision-model';
import {
  ENDED_OPERATION_LINE,
  closesBeforeNextPack,
  giveLapsed,
  openingTime,
  programStopped,
  reasonDetailTexts,
  reasonText,
  savedToDecline,
} from '../core/relief-reason-text';
import { typedPart } from '../core/typed-work';
import { decisionDraftKey, dropDecisionDraft, readDecisionDraft, saveDecisionDraft } from '../core/relief-decision-draft';
import { Icon } from '../core/ui';
import { reliefStageTone } from './relief-steps';
type Keys = 'contract' | 'client_uuid' | 'attempt_id';
export type DecisionEditorIntent =
  | { kind: 'approve'; fields: Omit<Extract<Decide, { decision: 'approve' }>, Keys> }
  | { kind: 'decline'; fields: Omit<Extract<Decide, { decision: 'decline' }>, Keys> }
  | { kind: 'make-up-approve' }
  | { kind: 'make-up-refuse'; reason: string }
  | { kind: 'refresh' | 'compare' | 'recover' | 'coverage' | 'mapping' | 'physical' | 'waiting' | 'back-to-review' };
type Form = {
  decision: '' | 'approve' | 'decline' | 'make_up';
  quantity: string;
  citizenReason: string;
  note: string;
  reference: string;
  makeUpReason: '' | MakeUpReason;
  makeUpNote: string;
};
const blank = (): Form => ({ decision: '', quantity: '', citizenReason: '', note: '', reference: '', makeUpReason: '', makeUpNote: '' });
/** FI-12 (24 Dec 2026): the reasons staff give most, as a start the reviewer can change before saving. */
export const DECLINE_REASONS: readonly { label: string; text: string }[] = [
  { label: 'Already got a pack', text: 'Your family already received relief in this relief operation.' },
  { label: 'Outside the affected area', text: 'Your address is outside the areas this relief operation covers.' },
  { label: 'Same as another request', text: 'Your family already has another request for this relief. We are reviewing that one.' },
];
const GENERIC_APPROVE = reasonText('MANUAL_DECISION_UNAVAILABLE');
@Component({
  selector: 'app-relief-decision-editor',
  host: { '[class.embedded]': 'embedded()' },
  imports: [ManilaPipe, FormsModule, Icon],
  templateUrl: './relief-decision-editor.html',
  styleUrl: './relief-rule-editor.css',
})
export class ReliefDecisionEditor {
  readonly context = input.required<DecisionDetailR2>();
  /** "17 Dec 2026" for a Manila day (YYYY-MM-DD), as the app says it. */
  protected day(d: string | null | undefined) {
    return d ? fmtDate(d + 'T00:00:00+08:00') : '';
  }
  /** Redesign A (16 Dec 2026): inside the request page's step card, which already shows the program and past relief. */
  readonly embedded = input(false);
  protected readonly plainQty = plainQty;
  /** Review run 3 (19 Dec 2026): "100 packs", "1 pack". */
  protected readonly qu = qtyUnit;
  protected readonly allowanceLine = plainAllowance;
  /** The newer server says itself how often a family in a center gets it; the page then doesn't say it a second time. */
  protected readonly saysCenter = (text: string) => /evacuation cent(er|re)/i.test(text);
  protected readonly familyTitle = familyTitle;
  readonly noteAllowed = input(false);
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly uncertain = input('');
  readonly conflict = input(false);
  readonly error = input('');
  /** The support reference of a decision saved in this visit (designer, 15 Dec 2026). */
  readonly savedRef = input<string | null>(null);
  /** N6 (25 Dec 2026): the day a waiting request comes back (YYYY-MM-DD). The server sends no allowance while it waits. */
  readonly waitsUntil = input<string | null | undefined>(null);
  /** FI-30: the signed-in person has Approve make-up packs (the server still refuses the one who asked). */
  readonly makeUpApprover = input(false);
  /** N25: the reviewer's entries came back from this tab's draft after a reload or a new sign-in. */
  readonly restored = signal(false);
  readonly action = output<DecisionEditorIntent>();
  readonly form = signal<Form>(blank());
  readonly reviewed = signal(false);
  readonly dirty = signal(false);
  readonly changed = signal(false);
  private baseline = '';
  private readonly reviewedContext = signal<DecisionDetailR2 | null>(null);
  /** What changed since the reviewer's basis, in the page's words (Final-QA F-3). */
  readonly changes = computed(() => {
    const before = this.reviewedContext();
    return this.changed() && before ? decisionBasisChanges(before, this.context()) : [];
  });
  readonly locked = computed(
    () =>
      this.busy() ||
      this.blocked() ||
      !!this.uncertain() ||
      this.conflict() ||
      this.changed() ||
      !this.context().applicable_assignment ||
      !decisionOpen(this.context()),
  );
  protected readonly isOpen = computed(() => decisionOpen(this.context()));
  /** Review run 3 (19 Dec 2026): the next pack date alone stops the pack, so Eligibility says "Not yet" as the allowance does. */
  protected readonly notYet = computed(() => {
    const c = this.context();
    return c.allowance?.reason_code === 'RELIEF_NOT_YET_ELIGIBLE' && c.evaluation?.status !== 'eligible';
  });
  /** Relief plan 4.5: the waiting list is offered beside the decision while the request is under review. */
  protected readonly waitingOffered = computed(() => {
    const c = this.context();
    return c.allowance?.reason_code === 'RELIEF_NOT_YET_ELIGIBLE' && c.intake.stage === 'under_review' && !c.manual_decision;
  });
  /** The Eligibility row's word: "Not yet" with the next pack date when only the allowance stops the pack. */
  protected eligibilityWord(status: string) {
    if (this.notYet()) {
      const next = this.day(this.context().allowance?.next_pack_date);
      return next ? `Not yet · next pack ${next}` : 'Not yet';
    }
    if (this.operationEnded()) return 'Its relief operation has ended';
    if (this.giveChanged()) return this.giveStuck() ? 'Nothing can be given from this choice yet' : 'What to give has to be chosen again';
    if (this.opensOn()) return `Its relief operation opens on ${this.opensOn()}`;
    return status === 'eligible'
      ? 'Eligible'
      : status === 'ineligible'
        ? 'Not eligible'
        : status === 'needs_configuration'
          ? 'Program allowance not set up yet'
          : 'Needs checking first';
  }
  protected readonly appealing = computed(() => this.context().intake.stage === 'appeal_under_review');
  /** F3 (25 Dec 2026): with an approval the family reads these words as a message (when and where to collect), not a reason. */
  protected readonly messageBox = computed(() => ['approve', 'make_up'].includes(this.form().decision));
  /** Every reason behind a refused Approve or Decline, with the codes its detail names (matrix G G2.8, G2.9). */
  protected readonly blockCodes = computed(() => {
    const caps = this.context().capabilities,
      out = new Set<string>();
    for (const r of [...caps.approve.reasons, ...caps.decline.reasons]) {
      out.add(r.code);
      for (const code of (r.detail ?? '').split(',')) if (code.trim()) out.add(code.trim());
    }
    return out;
  });
  /**
   * G2.8: the request's relief operation has ended. Nothing can be approved against it; a request under review is matched
   * to the operation now running in step 2. Live test 24 Dec 2026: the server says so (`operation.ended`) and still takes a
   * decline, or Keep the decline of an appeal; an older server (no `ended`) is read from the signs below, and refused both.
   */
  readonly operationEnded = computed(() => {
    const c = this.context(),
      codes = this.blockCodes();
    if (!decisionOpen(c)) return false;
    if (typeof c.operation?.ended === 'boolean') return c.operation.ended;
    const ends = Date.parse(c.coverage.scope.cycle.ends_at),
      now = Date.parse(c.server_time);
    return (
      c.allowance?.reason_code === 'RELIEF_OPERATION_CLOSED' ||
      codes.has('RELIEF_OPERATION_CLOSED') ||
      (Number.isFinite(ends) && Number.isFinite(now) && ends <= now) ||
      (this.appealing() && codes.has('MAPPING_OR_PUBLICATION_CHANGED') && !c.capabilities.decline.allowed)
    );
  });
  /**
   * 26 Dec 2026: the request's program was archived or paused meanwhile, as a newer server says. Nothing can be approved from
   * an archived one: the request is matched to another program in step 2, or declined. A paused one is waited for.
   */
  readonly programStop = computed(() => {
    const c = this.context();
    return decisionOpen(c) && !this.operationEnded() ? programStopped(c.evaluation?.reasons) : '';
  });
  readonly programArchived = computed(() => this.programStop() === 'archived');
  /**
   * 26 Dec 2026: the family's record, the program or its item changed since step 2, so What to give is chosen again before
   * anything else (a family that corrected its record after a decline and appealed). A request under review always can; in
   * an appeal only a newer server opens step 2, the one that then also takes Keep the decline.
   */
  readonly giveChanged = computed(() => {
    const c = this.context();
    return (
      decisionOpen(c) && !this.operationEnded() && ['changed', 'stuck'].includes(giveLapsed(c)) && (!this.appealing() || this.mayDecline())
    );
  });
  /** It was chosen again minutes ago and still can't be given: what else may be in the way is said, and whom to ask. */
  readonly giveStuck = computed(() => giveLapsed(this.context()) === 'stuck');
  /** 26 Dec 2026: the day the chosen relief operation opens, while that is still to come; nothing is decided for it before. */
  readonly opensOn = computed(() => {
    const c = this.context();
    return c.mapping && decisionOpen(c) && giveLapsed(c) === 'early' ? openingTime(c.mapping.cycle.opens_at) : '';
  });
  /** What to give was saved into it to decline the request: the decline comes first, and the button back to step 2 is a small one. */
  protected readonly onlyToDecline = computed(() => this.mayDecline() && savedToDecline(this.context().mapping));
  /** Live test G2.8: the words for an appeal (or decline) of an ended operation, where the decline is still taken. */
  protected readonly endedLine = ENDED_OPERATION_LINE;
  /** G2.9: an appeal whose past-relief check went stale since the decline is approved only after it is checked again. */
  readonly recheckCoverage = computed(() => {
    const c = this.context();
    return (
      this.appealing() &&
      decisionOpen(c) &&
      !this.operationEnded() &&
      !this.programStop() &&
      !this.giveChanged() &&
      (c.coverage.status !== 'current' || c.coverage.gaps.length > 0 || this.blockCodes().has('COVERAGE_REVIEW_REQUIRED'))
    );
  });
  /**
   * Why Approve is not open, plainly; the reason the server names rather than the general line where it names one. Left
   * out when the waiting list beside it already says "Not yet", or a card above says what to do (operation ended, program
   * archived, choose what to give again, check past relief again).
   */
  protected approveNotes(): string[] {
    if (this.operationEnded() || this.programArchived() || this.giveChanged() || this.recheckCoverage()) return [];
    if (this.opensOn())
      return [
        `Its relief operation opens on ${this.opensOn()}. Decide the request from then, or choose another operation on the What to give step.`,
      ];
    // A pause is named also before the next pack date: on that day Approve would still be grey (26 Dec 2026).
    if (this.notYet() && this.programStop()) return [`To approve: ${this.text('RELIEF_PROGRAM_PAUSED')}`];
    // An appeal has no waiting list beside it to say the date that stops the pack (26 Dec 2026: Approve was grey without a word).
    if (this.appealing() && this.notYet()) {
      const al = this.context().allowance,
        next = this.day(al?.next_pack_date);
      return [
        (this.closesFirst()
          ? `This family’s next pack date, ${next}, comes after its relief operation closes: approving then needs a new request in an open operation.`
          : next
            ? `Approve on appeal opens on ${next}, this family’s next pack date.`
            : 'It isn’t time yet for this family’s next pack.') +
          (this.mayMakeUp()
            ? ' Can’t wait? Choose Make-up pack below.'
            : (al?.make_up_this_period ?? 0) > 0
              ? ' It already had its make-up pack for this period, so another one isn’t open.'
              : ''),
      ];
    }
    const notes = this.context()
      .capabilities.approve.reasons.filter((r) => !(this.notYet() && r.code === 'MANUAL_DECISION_UNAVAILABLE'))
      .flatMap((r) => (r.code === 'MANUAL_DECISION_UNAVAILABLE' ? reasonDetailTexts(r) : [this.text(r.code)]))
      .map((t) => (t === GENERIC_APPROVE ? t : `To approve: ${t}`));
    return [...new Set(notes)];
  }
  /** Waiting for the next pack date doesn't help this appeal: its relief operation closes before it. */
  private readonly closesFirst = computed(() => closesBeforeNextPack(this.context()));
  /** What the appeal can be answered with as things stand; nothing more once it was answered (26 Dec 2026). */
  protected readonly appealNext = computed(() => {
    if (!this.appealing() || !this.isOpen()) return '';
    if (this.operationEnded() && this.mayDecline()) return 'Its relief operation has ended, so keep the decline below, with a reason.';
    if (this.programArchived())
      return 'Its program was archived: choose another program to approve on appeal, or keep the decline below, with a reason.';
    if (this.programStop())
      return 'Its program is paused: wait until it is resumed to approve on appeal, or keep the decline below, with a reason.';
    if (this.mayMakeUp()) return 'Decide again below: send a make-up pack for a second approval, or keep the decline with a reason.';
    if (this.notYet()) {
      const next = this.day(this.context().allowance?.next_pack_date);
      return this.closesFirst()
        ? `Its next pack date (${next}) comes after its relief operation closes, so keep the decline below, with a reason.`
        : `Its next pack date${next ? ` (${next})` : ''} hasn’t come: keep the decline below, with a reason, or approve on appeal from that day.`;
    }
    return 'Decide again below: approve on appeal, or keep the decline with a reason.';
  });
  /** Why Decline is not open, in the same way (never the approve line: matrix G G2.8). */
  protected declineNotes(): string[] {
    if (this.operationEnded() || this.giveChanged() || this.opensOn()) return [];
    if (this.programStop() === 'paused' && !this.mayDecline()) return ['To decline: it opens again once the program is resumed.'];
    const notes = this.context().capabilities.decline.reasons.flatMap((r) => {
      const texts = r.code === 'MANUAL_DECISION_UNAVAILABLE' ? reasonDetailTexts(r) : [this.text(r.code)];
      return texts.map((t) =>
        t === GENERIC_APPROVE ? 'To decline: reload the request. If declining still isn’t open, ask your coordinator.' : `To decline: ${t}`,
      );
    });
    return [...new Set(notes)];
  }
  /** A make-up pack is approved by the second person only: until then nothing on the page calls it approved. */
  protected readonly waitsForSecond = computed(() => {
    const d = this.context().manual_decision;
    return d?.kind === 'approve' && !!d.make_up && !d.make_up.approval;
  });
  /** FI-30: who asked for the make-up pack waiting for its second approval is the person signed in. */
  protected readonly askedByMe = computed(() => {
    const c = this.context(),
      who = c.manual_decision?.actor?.person_id;
    return !!who && who === c.actor.person_id;
  });
  /** FI-12: the common decline reasons offered as choices. */
  protected readonly declineReasons = DECLINE_REASONS;
  /** FI-12: a common reason fills the box; the reviewer can still change it. */
  useReason(text: string) {
    this.update('citizenReason', text);
  }
  protected readonly makeUpReasons = MAKE_UP_REASONS;
  /** Relief plan 4.6: the reason's words for a saved make-up pack. */
  protected makeUpLabel(code: string) {
    return MAKE_UP_REASONS.find((r) => r.code === code)?.label ?? code;
  }
  /** The second person's refusal reason, for a make-up pack waiting for approval. */
  protected readonly refuseReason = signal('');
  protected readonly refusing = signal(false);
  /**
   * Relief plan 4.6 (D6): a make-up pack is offered when the allowance is all that stops the pack. In an appeal too (26 Dec
   * 2026): the server takes it, and a family whose next pack date hasn't come could only be refused a second time.
   */
  readonly mayMakeUp = computed(() => {
    const c = this.context(),
      e = c.make_up_evaluation;
    return (
      !!c.mapping &&
      e?.status === 'eligible' &&
      !!e.binding &&
      c.identity.status === 'current' &&
      c.coverage.status === 'current' &&
      c.coverage.gaps.length === 0
    );
  });
  readonly mayApprove = computed(() => {
    const c = this.context(),
      e = c.evaluation;
    return (
      !!c.mapping &&
      c.capabilities.approve.allowed &&
      e?.status === 'eligible' &&
      !!e.binding &&
      c.identity.status === 'current' &&
      c.coverage.status === 'current' &&
      c.coverage.gaps.length === 0
    );
  });
  readonly mayDecline = computed(() => !!this.context().mapping && this.context().capabilities.decline.allowed);
  /**
   * Live test G1.7 (24 Dec 2026): "Take it off the waiting list" shows only when the server says it will take it
   * (`capabilities.back_to_review.allowed`: on the waiting list, with Approve relief). An older server sends no such
   * field, so the button stays hidden there instead of failing (no dead control).
   */
  readonly mayBackToReview = computed(() => this.context().capabilities.back_to_review?.allowed === true);
  readonly quantityValid = computed(() => {
    const m = this.context().mapping;
    return (
      !!m &&
      exactDecimalValid(this.form().quantity, m.line.item.unit.precision) &&
      exactDecimalEquivalent(this.form().quantity, m.line.quantity, m.line.item.unit.precision)
    );
  });
  readonly canDecide = computed(() => {
    const f = this.form();
    return (
      !this.locked() &&
      this.reviewed() &&
      f.note.length <= RELIEF_NOTE_MAX &&
      (!f.note || this.noteAllowed()) &&
      f.reference.length <= 2000 &&
      f.citizenReason.length <= 2000 &&
      ((f.decision === 'approve' && this.mayApprove() && this.quantityValid()) ||
        (f.decision === 'make_up' &&
          this.mayMakeUp() &&
          this.quantityValid() &&
          !!f.makeUpReason &&
          (f.makeUpReason !== 'other' || !!f.makeUpNote.trim()) &&
          f.makeUpNote.length <= 2000) ||
        (f.decision === 'decline' && this.mayDecline() && !!f.citizenReason.trim()))
    );
  });
  private againFirst() {
    return this.giveStuck()
      ? 'Nothing can be given from this choice yet (see above).'
      : 'Choose what to give again first (the button above).';
  }
  /** Why Approve can't be chosen now, in the same words before and after somebody chose it (26 Dec 2026). */
  private approveWhy(): string {
    return this.operationEnded()
      ? this.appealing() && this.mayDecline()
        ? 'Its relief operation has ended: approving needs a new request in an open operation.'
        : 'Its relief operation has ended.'
      : this.programArchived()
        ? 'Its program was archived. Choose another program first (the button above).'
        : this.giveChanged()
          ? this.againFirst()
          : this.recheckCoverage()
            ? 'Check past relief again first (the button above).'
            : (this.approveNotes()[0] ?? 'You can approve once the checks above are done.');
  }
  /** New-user walk (16 Dec 2026): what is still missing before Save, in plain words; empty when ready. */
  readonly decideBlocker = computed(() => {
    const f = this.form();
    if (this.locked()) return '';
    if (!f.decision) {
      // Only what can be chosen now: it said "Choose Approve or Decline" under a grey Approve (26 Dec 2026).
      const yes = this.appealing() ? '“Approve on appeal”' : 'Approve',
        no = this.appealing() ? '“Keep the decline”' : 'Decline',
        rest = [this.mayMakeUp() ? '“Make-up pack”' : '', this.mayDecline() ? no : ''].filter(Boolean).join(' or ');
      if (this.waitingOffered()) return `Put it on the waiting list (the button above)${rest && ', or choose ' + rest}.`;
      if (this.mayApprove()) return `Choose ${[yes, rest].filter(Boolean).join(' or ')}.`;
      if (this.notYet()) return rest ? `Choose ${rest}.` : 'Nothing can be chosen yet. The reason stands above.';
      return this.approveWhy() + (rest && ` ${rest} can be chosen now.`);
    }
    if (f.decision === 'approve' && !this.mayApprove()) return this.approveWhy();
    if (f.decision === 'approve' && !this.quantityValid()) {
      const m = this.context().mapping;
      return m
        ? `The amount must be ${qtyUnit(m.line.quantity, m.line.item.unit.unit_code)}, as on the Program step. Reload the request.`
        : 'Choose a program first.';
    }
    if (f.decision === 'make_up' && !this.mayMakeUp()) return 'A make-up pack is not open for this request.';
    if (f.decision === 'make_up' && !f.makeUpReason) return 'Choose why the family needs a make-up pack.';
    if (f.decision === 'make_up' && f.makeUpReason === 'other' && !f.makeUpNote.trim()) return 'Say why the family needs a make-up pack.';
    if (f.decision === 'decline' && !this.mayDecline())
      return this.operationEnded()
        ? 'Its relief operation has ended.'
        : this.giveChanged()
          ? this.againFirst()
          : this.opensOn()
            ? `Its relief operation opens on ${this.opensOn()}. Decide the request from then.`
            : (this.declineNotes()[0] ?? 'Declining is not open for this request.');
    if (f.decision === 'decline' && !f.citizenReason.trim()) return 'Write the reason the resident will see.';
    if (f.note && !this.noteAllowed()) return 'Remove the staff note: your role can’t add one.';
    if (f.note.length > RELIEF_NOTE_MAX) return 'Keep the staff note to 4,000 characters.';
    if (f.reference.length > 2000 || f.citizenReason.length > 2000) return 'Keep each text under 2,000 characters.';
    if (!this.reviewed()) return 'Tick the box to say you checked the request.';
    return '';
  });
  // The stamp leaves out the time-bound binding and read times, so a renewal keeps the reviewer's entries (F-3).
  private stamp(c: DecisionDetailR2) {
    return decisionBasis(c);
  }
  private open(c: DecisionDetailR2) {
    return decisionOpen(c);
  }
  constructor() {
    // The decision's own entries are kept (N25, below); the reason for refusing a make-up pack is not.
    typedPart(() => (this.refusing() && this.refuseReason().trim() ? this.refuseReason() : null));
    effect(() => {
      if (!this.noteAllowed())
        untracked(() => {
          this.form.update((f) => ({ ...f, note: '' }));
          this.reviewed.set(false);
        });
    });
    effect(() => {
      const c = this.context(),
        stamp = this.stamp(c);
      untracked(() => {
        if (stamp === this.baseline) return;
        this.reviewed.set(false);
        if (this.baseline && this.dirty() && this.open(c)) {
          this.changed.set(true);
          return;
        }
        this.baseline = stamp;
        this.reviewedContext.set(c);
        this.clear();
        this.restoreDraft(c);
      });
    });
    effect(() => {
      this.uncertain();
      this.conflict();
      untracked(() => this.reviewed.set(false));
    });
  }
  private clear() {
    this.form.set(blank());
    this.reviewed.set(false);
    this.dirty.set(false);
    this.changed.set(false);
    this.restored.set(false);
  }
  private draftKey(c: DecisionDetailR2) {
    return decisionDraftKey(c.actor.person_id, c.intake.id, c.intake.version);
  }
  /**
   * N25: brings back what this person chose and typed on this request before a reload or a new sign-in; a choice the
   * request no longer allows is dropped, the texts stay. FI-12: with nothing kept, Approve is chosen once every check
   * above is done and the family is eligible (the desk's usual answer); Decline stays one press away, and the one tick
   * below is still the reviewer's own. An appeal is decided again from nothing chosen.
   */
  private restoreDraft(c: DecisionDetailR2) {
    if (!this.open(c)) {
      dropDecisionDraft(this.draftKey(c));
      return;
    }
    const d = readDecisionDraft(this.draftKey(c));
    if (!d) {
      if (this.mayApprove() && !this.appealing() && c.mapping)
        this.form.update((f) => ({ ...f, decision: 'approve', quantity: c.mapping!.line.quantity }));
      return;
    }
    const allowed =
      (d.decision === 'approve' && this.mayApprove()) ||
      (d.decision === 'make_up' && this.mayMakeUp()) ||
      (d.decision === 'decline' && this.mayDecline());
    const decision = allowed ? d.decision : '';
    this.form.set({
      ...blank(),
      decision,
      quantity: (decision === 'approve' || decision === 'make_up') && c.mapping ? c.mapping.line.quantity : '',
      citizenReason: d.citizenReason,
      note: this.noteAllowed() ? d.note : '',
      reference: d.reference,
      makeUpReason: MAKE_UP_REASONS.some((r) => r.code === d.makeUpReason) ? (d.makeUpReason as MakeUpReason) : '',
      makeUpNote: d.makeUpNote,
    });
    this.dirty.set(true);
    this.restored.set(true);
  }
  update(key: keyof Form, value: string) {
    if (this.locked() || (key === 'note' && !this.noteAllowed())) return;
    if (key === 'decision' && !['', 'approve', 'decline', 'make_up'].includes(value)) return;
    // Redesign A (16 Dec 2026): approving uses the amount saved on the Program step, so it is not typed twice.
    const m = this.context().mapping;
    if (key === 'decision' && (value === 'approve' || value === 'make_up') && m)
      this.form.update((f) => ({ ...f, quantity: m.line.quantity }));
    this.form.update((f) => ({ ...f, [key]: value }));
    this.dirty.set(true);
    this.reviewed.set(false);
    const f = this.form();
    saveDecisionDraft(this.draftKey(this.context()), { ...f, note: this.noteAllowed() ? f.note : '' });
  }
  /** Take the current basis for review and keep the entries; the review box must be ticked again (F-3). */
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    const c = this.context();
    this.baseline = this.stamp(c);
    this.reviewedContext.set(c);
    this.changed.set(false);
    this.reviewed.set(false);
    if ((this.form().decision === 'approve' || this.form().decision === 'make_up') && c.mapping)
      this.form.update((f) => ({ ...f, quantity: c.mapping!.line.quantity }));
    if (
      (this.form().decision === 'approve' && !this.mayApprove()) ||
      (this.form().decision === 'make_up' && !this.mayMakeUp()) ||
      (this.form().decision === 'decline' && !this.mayDecline())
    )
      this.form.update((f) => ({ ...f, decision: '' }));
  }
  acknowledgeRecorded(c: DecisionDetailR2) {
    if (c.intake.id !== this.context().intake.id) return;
    dropDecisionDraft(this.draftKey(this.context()));
    dropDecisionDraft(this.draftKey(c));
    this.baseline = this.stamp(c);
    this.reviewedContext.set(c);
    this.clear();
  }
  decide() {
    if (!this.canDecide()) return;
    // Pressing it makes the choice theirs, also the Approve that was chosen for them: when the request turns out changed just
    // before sending, the card says so (26 Dec 2026: the tick only went away, and nothing was sent or said).
    this.dirty.set(true);
    const c = this.context(),
      m = c.mapping!,
      f = this.form(),
      common = {
        expected_intake_version: c.intake.version,
        expected_operation_version: c.operation.version,
        expected_mapping_version: m.version,
        expected_publication_id: m.publication.id,
        expected_rule_revision: m.publication.revision,
        expected_material_hash: m.publication.material_hash,
        expected_identity_fingerprint: c.identity.fingerprint,
        expected_coverage_generation: c.coverage.generation,
        expected_scope_version: c.coverage.scope.version,
        note: f.note.trim() || null,
        supporting_reference: f.reference.trim() || null,
      };
    if (f.decision === 'make_up') {
      this.action.emit({
        kind: 'approve',
        fields: {
          ...common,
          decision: 'approve',
          evaluation_binding: c.make_up_evaluation!.binding!,
          lines: [{ item_id: m.line.item.id, unit: structuredClone(m.line.item.unit), quantity: f.quantity }],
          citizen_reason: f.citizenReason.trim() || null,
          make_up: { reason_code: f.makeUpReason as MakeUpReason, note: f.makeUpNote.trim() || null },
        },
      });
    } else if (f.decision === 'approve') {
      this.action.emit({
        kind: 'approve',
        fields: {
          ...common,
          decision: 'approve',
          evaluation_binding: c.evaluation!.binding!,
          lines: [{ item_id: m.line.item.id, unit: structuredClone(m.line.item.unit), quantity: f.quantity }],
          citizen_reason: f.citizenReason.trim() || null,
        },
      });
    } else
      this.action.emit({
        kind: 'decline',
        fields: { ...common, decision: 'decline', evaluation_binding: null, lines: [], citizen_reason: f.citizenReason.trim() },
      });
  }
  readonly stageLabel = distributionPhaseLabel;
  readonly tone = reliefStageTone;
  /** A server reason or gap in plain words, chosen by its code. */
  readonly text = reasonText;
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
}
