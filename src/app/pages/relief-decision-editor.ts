import { plainQty, qtyUnit } from '../core/relief-qty';
import { familyTitle } from '../core/relief-family';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { ManilaPipe, fmtDate } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { exactDecimalEquivalent, exactDecimalValid } from '../core/relief-stock-api';
import { distributionPhaseLabel } from '../core/relief-distribution-view';
import type { DecisionDetailR2 } from '../core/relief-coverage-extension';
import { MAKE_UP_REASONS, type Decide, type MakeUpReason } from '../core/relief-coverage-types';
import { decisionBasis, decisionBasisChanges, decisionOpen, RELIEF_NOTE_MAX } from '../core/relief-decision-model';
import { reasonText } from '../core/relief-reason-text';
import { Icon } from '../core/ui';
import { reliefStageTone } from './relief-steps';
type Keys = 'contract' | 'client_uuid' | 'attempt_id';
export type DecisionEditorIntent =
  | { kind: 'approve'; fields: Omit<Extract<Decide, { decision: 'approve' }>, Keys> }
  | { kind: 'decline'; fields: Omit<Extract<Decide, { decision: 'decline' }>, Keys> }
  | { kind: 'make-up-approve' }
  | { kind: 'make-up-refuse'; reason: string }
  | { kind: 'refresh' | 'compare' | 'recover' | 'coverage' | 'mapping' | 'physical' | 'waiting' };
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
  protected readonly familyTitle = familyTitle;
  readonly noteAllowed = input(false);
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly uncertain = input('');
  readonly conflict = input(false);
  readonly error = input('');
  /** The support reference of a decision saved in this visit (designer, 15 Dec 2026). */
  readonly savedRef = input<string | null>(null);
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
    return status === 'eligible'
      ? 'Eligible'
      : status === 'ineligible'
        ? 'Not eligible'
        : status === 'needs_configuration'
          ? 'Program allowance not set up yet'
          : 'Needs checking first';
  }
  /** Why Approve is not open, plainly; left out when the waiting list beside it already says "Not yet". */
  protected approveNotes() {
    return this.context()
      .capabilities.approve.reasons.filter((r) => !(this.notYet() && r.code === 'MANUAL_DECISION_UNAVAILABLE'))
      .map((r) => (r.code === 'MANUAL_DECISION_UNAVAILABLE' ? this.text(r.code) : `To approve: ${this.text(r.code)}`));
  }
  protected readonly appealing = computed(() => this.context().intake.stage === 'appeal_under_review');
  protected readonly makeUpReasons = MAKE_UP_REASONS;
  /** Relief plan 4.6: the reason's words for a saved make-up pack. */
  protected makeUpLabel(code: string) {
    return MAKE_UP_REASONS.find((r) => r.code === code)?.label ?? code;
  }
  /** The second person's refusal reason, for a make-up pack waiting for approval. */
  protected readonly refuseReason = signal('');
  protected readonly refusing = signal(false);
  /** Relief plan 4.6 (D6): a make-up pack is offered when the allowance is all that stops the pack. */
  readonly mayMakeUp = computed(() => {
    const c = this.context(),
      e = c.make_up_evaluation;
    return (
      !this.appealing() &&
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
  /** New-user walk (16 Dec 2026): what is still missing before Save, in plain words; empty when ready. */
  readonly decideBlocker = computed(() => {
    const f = this.form();
    if (this.locked()) return '';
    if (!f.decision) return 'Choose Approve or Decline.';
    if (f.decision === 'approve' && !this.mayApprove()) return 'You can approve once the checks above are done.';
    if (f.decision === 'approve' && !this.quantityValid()) {
      const m = this.context().mapping;
      return m
        ? `The amount must be ${plainQty(m.line.quantity)} ${m.line.item.unit.unit_code}, as on the Program step. Reload the request.`
        : 'Choose a program first.';
    }
    if (f.decision === 'make_up' && !this.mayMakeUp()) return 'A make-up pack is not open for this request.';
    if (f.decision === 'make_up' && !f.makeUpReason) return 'Choose why the family needs a make-up pack.';
    if (f.decision === 'make_up' && f.makeUpReason === 'other' && !f.makeUpNote.trim()) return 'Say why the family needs a make-up pack.';
    if (f.decision === 'decline' && !this.mayDecline()) return 'Declining is not open for this request.';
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
    this.baseline = this.stamp(c);
    this.reviewedContext.set(c);
    this.clear();
  }
  decide() {
    if (!this.canDecide()) return;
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
