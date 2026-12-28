import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { ManilaPipe, fmtDate, manilaInput } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { coverageHasKnownRecords } from '../core/relief-coverage-records';
import { centerHelpAt, coverageOpenStage, noneOfItem } from '../core/relief-coverage-checks';
import { qtyUnit } from '../core/relief-qty';
import { exactDecimalValid } from '../core/relief-stock-api';
import type * as T from '../core/relief-coverage-types';
import type { AddCoverageEntryR2, CorrectCoverageEntryR2 } from '../core/relief-coverage-extension';
import type { CoverageContextR3 } from '../core/relief-coverage-read-types';
import type { SystemRelief } from '../core/relief-operation-projections';
import { distributionPhaseLabel, type DistributionPhase } from '../core/relief-distribution-view';
import { reasonText } from '../core/relief-reason-text';
import { typedPart } from '../core/typed-work';
import { Icon } from '../core/ui';
import { revealRefusals } from './reveal-alert';
import { reliefStageTone } from './relief-steps';
type CommandKeys = 'contract' | 'client_uuid' | 'attempt_id';
export type CoverageEditorIntent =
  | { kind: 'add_entry'; fields: Omit<AddCoverageEntryR2, CommandKeys> }
  | { kind: 'correct_entry'; entry_id: string; fields: Omit<CorrectCoverageEntryR2, CommandKeys> }
  | { kind: 'review'; fields: Omit<T.ReviewCoverage, CommandKeys> }
  | { kind: 'refresh' | 'compare' | 'recover' | 'sources' | 'entries' | 'decision' };
type FactForm = {
  source: string;
  externalKey: string;
  link: '' | 'new' | 'existing';
  assistanceKey: string;
  quantity: string;
  stage: '' | 'issued' | 'received';
  occurredAt: string;
  effectiveAt: string;
  reference: string;
};
const blankFact = (): FactForm => ({
  source: '',
  externalKey: '',
  link: '',
  assistanceKey: '',
  quantity: '',
  stage: '',
  occurredAt: '',
  effectiveAt: '',
  reference: '',
});
/** Explicit local date/time, rejecting calendar rollover and nonexistent local times. */
function coverageLocalTime(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return null;
  const d = new Date(value),
    p = m.slice(1).map((x) => Number(x ?? 0));
  return Number.isFinite(d.valueOf()) &&
    d.getFullYear() === p[0] &&
    d.getMonth() + 1 === p[1] &&
    d.getDate() === p[2] &&
    d.getHours() === p[3] &&
    d.getMinutes() === p[4] &&
    d.getSeconds() === p[5]
    ? d.toISOString()
    : null;
}
@Component({
  selector: 'app-relief-coverage-editor',
  host: { '[class.embedded]': 'embedded()' },
  imports: [ManilaPipe, FormsModule, Icon],
  templateUrl: './relief-coverage-editor.html',
  styleUrl: './relief-rule-editor.css',
})
export class ReliefCoverageEditor {
  /** The operation's dates; one made to stay open reads "until it is closed", as on Operations (19 Dec 2026). */
  cycleDates(c: { starts_at: string; ends_at: string }) {
    const from = fmtDate(c.starts_at);
    return Date.parse(c.ends_at) - Date.parse(c.starts_at) > 200 * 86400_000
      ? from + ', until it is closed'
      : from + ' to ' + fmtDate(c.ends_at);
  }
  readonly context = input.required<CoverageContextR3>();
  /** Redesign A (16 Dec 2026): inside the request page's step card, which already names the family and the step. */
  readonly embedded = input(false);
  readonly sources = input<T.CoverageSource[]>([]);
  readonly entries = input<T.CoverageEntry[]>([]);
  readonly sourcesComplete = input(false);
  readonly entriesComplete = input(false);
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly conflict = input(false);
  readonly uncertain = input('');
  readonly error = input('');
  /** The support reference of a check saved in this visit (designer, 15 Dec 2026). */
  readonly savedRef = input<string | null>(null);
  /** Relief the family got through this system for the saved program, as step 2 reads it (Ella, 22 Dec 2026). */
  readonly systemRelief = input<SystemRelief>({ state: 'unknown' });
  readonly systemLine = computed(() => {
    const s = this.systemRelief();
    return s.state === 'given' ? s.text : '';
  });
  /** Whether step 4 counts that relief against the allowance: not a pack from another operation under a once-per-operation rule. */
  readonly systemCount = computed(() => {
    const s = this.systemRelief();
    return s.state === 'given' && !s.counts
      ? 'It was in another operation, so it does not count against this operation’s allowance.'
      : 'Step 4 counts this against their allowance.';
  });
  /** The one line under "Relief this family already got" when nothing is found anywhere. */
  readonly noneFound = computed(() =>
    this.systemRelief().state === 'none'
      ? 'No relief found for this family, in this system or in these lists.'
      : 'No relief found for this family in these lists.',
  );
  /**
   * 28 Dec 2026: Save what to give also checks past relief. When every list was read, none shows relief for this family and
   * the system gave none either, the check saves itself and the decision opens. Anything else waits for the person here.
   */
  readonly autoConfirm = input(false);
  private autoFor = '';
  readonly action = output<CoverageEditorIntent>();
  readonly form = signal<FactForm>(blankFact());
  readonly mode = signal<'add' | 'correct'>('add');
  /** Flow 3 (14 Dec 2026): the add-a-record form opens on request; most families have no record to add. */
  readonly formOpen = signal(false);
  readonly targetId = signal('');
  readonly correctionKind = signal<'' | 'replace' | 'void'>('');
  readonly correctionReason = signal('');
  readonly voidSource = signal('');
  readonly voidReference = signal('');
  readonly voidEffectiveAt = signal('');
  readonly reviewResult = signal<'' | 'confirmed_no_records' | 'reconciled_records'>('');
  readonly reviewReference = signal('');
  /** The note filled in for the chosen result. */
  readonly autoNote = computed(() =>
    this.result() === 'confirmed_no_records'
      ? 'Checked the family and center relief lists in the portal: no relief recorded for this family in this operation.'
      : this.result() === 'reconciled_records'
        ? this.cancelledOnly()
          ? 'Checked the family and center relief lists in the portal: an earlier request for this family in this operation was cancelled, so nothing was given.'
          : 'Checked the family and center relief lists in the portal: the relief recorded for this family in this operation is matched.'
        : '',
  );
  private lastAutoNote = '';
  readonly reviewedFact = signal(false);
  readonly reviewedRegister = signal(false);
  /**
   * Designer, 15 Dec 2026: once a check is saved, its result and the next step lead the page and the
   * "Save the result" form folds away; it opens again only to save a new check.
   */
  readonly recheck = signal(false);
  readonly dirty = signal(false);
  readonly changed = signal(false);
  private baseline = '';
  readonly locked = computed(
    () =>
      this.busy() ||
      this.blocked() ||
      this.conflict() ||
      !!this.uncertain() ||
      this.changed() ||
      !this.context().applicable_assignment ||
      !coverageOpenStage(this.context().intake_stage),
  );
  readonly source = computed(() => this.sources().find((x) => x.source_id === this.form().source) ?? null);
  readonly target = computed(() => this.entries().find((x) => x.id === this.targetId()) ?? null);
  readonly sourcePagesComplete = computed(() => this.sourcesComplete() && this.sources().length === this.context().source_count);
  readonly entryPagesComplete = computed(() => this.entriesComplete() && this.entries().length === this.context().entry_count);
  readonly hasCurrentEntries = computed(() => this.entries().some((x) => x.state === 'current'));
  readonly hasKnownRecords = computed(() => coverageHasKnownRecords(this.entries(), this.sources()));
  /**
   * Flow 3 walk (17 Dec 2026): relief the portal already counts for this family in this cycle (another request, or a
   * center hand-out). Shown under "Relief this family already got", so that card never says "none" while a list has some.
   */
  readonly portalRelief = computed(() =>
    this.sources().filter((s) => s.kind === 'authoritative_system' && s.reference !== null && s.reference !== 'normal-local-S05-S06'),
  );
  /**
   * The answer the page already gives, chosen for the reviewer (they can change it): "Matched the records" when relief is
   * known, "No relief yet" when every list and record has loaded and none shows any. Confirm then works right away.
   */
  readonly result = computed(
    () =>
      this.reviewResult() ||
      (this.hasKnownRecords()
        ? 'reconciled_records'
        : this.sourcePagesComplete() && this.entryPagesComplete()
          ? 'confirmed_no_records'
          : ''),
  );
  /** What is still to do. Inside the request page, "past relief is not checked yet" is the step itself, so it is left out. */
  readonly gaps = computed(() =>
    this.embedded() ? this.context().gaps.filter((g) => g.code !== 'COVERAGE_REVIEW_REQUIRED') : this.context().gaps,
  );
  readonly existingKeys = computed(() => [
    ...new Map(
      this.entries()
        .filter((x) => x.state === 'current')
        .map((x) => [x.assistance_key, x]),
    ).values(),
  ]);
  readonly factValid = computed(() => {
    const f = this.form(),
      effective = coverageLocalTime(f.effectiveAt),
      source = this.source();
    return (
      !!source &&
      source.kind !== 'authoritative_system' &&
      source.status !== 'unavailable' &&
      !!effective &&
      this.withinSource(effective, source) &&
      !!f.externalKey.trim() &&
      f.externalKey.length <= 2000 &&
      !!f.reference.trim() &&
      f.reference.length <= 2000 &&
      ['issued', 'received'].includes(f.stage) &&
      !!coverageLocalTime(f.occurredAt) &&
      exactDecimalValid(f.quantity, this.context().scope.item.unit.precision, this.noneAllowed()) &&
      (f.link === 'new' || (f.link === 'existing' && this.existingKeys().some((x) => x.assistance_key === f.assistanceKey)))
    );
  });
  readonly voidProvenance = computed<T.Provenance | null>(() => {
    const source = this.sources().find((x) => x.source_id === this.voidSource()),
      effective = coverageLocalTime(this.voidEffectiveAt()),
      reference = this.voidReference().trim();
    return source &&
      source.status !== 'unavailable' &&
      effective &&
      this.withinSource(effective, source) &&
      reference &&
      reference.length <= 2000
      ? { source: { source_id: source.source_id, source_version: source.source_version }, reference, effective_at: effective }
      : null;
  });
  readonly canSubmitFact = computed(
    () =>
      !this.locked() &&
      this.reviewedFact() &&
      (this.mode() === 'add'
        ? this.context().capabilities.add_entry.allowed && this.factValid()
        : !!this.target() &&
          this.canCorrect(this.target()!) &&
          !!this.correctionReason().trim() &&
          this.correctionReason().length <= 2000 &&
          ((this.correctionKind() === 'replace' && this.factValid()) || (this.correctionKind() === 'void' && !!this.voidProvenance()))),
  );
  /** Everything saving needs except the tick (pressing Confirm is the person saying they checked). */
  readonly canConfirm = computed(
    () =>
      !this.locked() &&
      this.context().capabilities.review.allowed &&
      this.context().gaps_complete === true &&
      this.sourcePagesComplete() &&
      this.entryPagesComplete() &&
      this.sources().every((x) => x.status !== 'unavailable') &&
      this.context().gaps.every((x) => x.resolution === 'review_source') &&
      !!this.result() &&
      !!this.reviewReference().trim() &&
      this.reviewReference().length <= 2000 &&
      (this.result() !== 'confirmed_no_records' || !this.hasKnownRecords()),
  );
  readonly canReview = computed(() => this.canConfirm() && this.reviewedRegister());
  /**
   * New-user walk (16 Dec 2026): a grey Save button never leaves the person guessing. The first thing still missing,
   * in the order the page asks for it; empty when Save is ready or locked for a reason shown elsewhere.
   */
  readonly reviewBlocker = computed(() => {
    const c = this.context();
    if (this.locked() || !c.capabilities.review.allowed) return '';
    if (c.gaps_complete !== true) return 'Some checks could not be read. Press Reload lists.';
    if (!this.sourcePagesComplete() || !this.entryPagesComplete()) return 'Open “Lists we checked” and show all lists and records first.';
    const down = this.sources().filter((x) => x.status === 'unavailable');
    if (down.length) return 'A list can’t be read right now. Try again later or press Reload lists.';
    const open = c.gaps.find((x) => x.resolution !== 'review_source');
    if (open) return this.text(open.code) + ' Fix this first.';
    if (!this.result()) return 'Choose what you found.';
    if (this.result() === 'confirmed_no_records' && this.hasKnownRecords())
      return 'A list shows relief for this family, so choose “Matched the records”.';
    if (!this.reviewReference().trim()) return 'Write a note or proof of your check.';
    if (this.reviewReference().length > 2000) return 'Keep the note under 2,000 characters.';
    if (!this.reviewedRegister()) return 'Tick the box to say you checked every list.';
    return '';
  });
  private stamp(c: CoverageContextR3) {
    return JSON.stringify([
      c.actor,
      c.intake_id,
      c.intake_stage,
      c.intake_version,
      c.operation_version,
      c.scope,
      c.generation,
      c.source_inventory_hash,
      c.capabilities,
    ]);
  }
  /** What the person entered here, for the page's question before it is left; the note filled in for them isn't theirs. */
  private entered(): unknown[] | null {
    const note = this.reviewReference() === this.lastAutoNote ? '' : this.reviewReference(),
      all = [
        ...Object.values(this.form()),
        this.correctionKind(),
        this.correctionReason(),
        this.voidSource(),
        this.voidReference(),
        this.voidEffectiveAt(),
        this.reviewResult(),
        note,
      ];
    return all.some(Boolean) ? all : null;
  }
  constructor() {
    revealRefusals(() => this.error());
    typedPart(() => this.entered());
    effect(() => {
      const c = this.context(),
        clear =
          this.autoConfirm() &&
          c.intake_stage === 'under_review' &&
          !c.review &&
          !this.dirty() &&
          !this.portalRelief().length &&
          this.systemRelief().state === 'none' &&
          this.result() === 'confirmed_no_records' &&
          this.canConfirm();
      untracked(() => {
        // Once for each request: after a save that failed the person presses Confirm.
        if (!clear || this.autoFor === c.intake_id) return;
        this.autoFor = c.intake_id;
        this.confirm();
      });
    });
    // Owner (17 Dec 2026, "fill in what can be"): the note says what the chosen result means, ready to save; staff can change it.
    effect(() => {
      const note = this.autoNote();
      untracked(() => {
        const now = this.reviewReference();
        if (!now || now === this.lastAutoNote) this.reviewReference.set(note);
        this.lastAutoNote = note;
      });
    });
    effect(() => {
      const stamp = this.stamp(this.context());
      untracked(() => {
        if (stamp === this.baseline) return;
        this.reviewedFact.set(false);
        this.reviewedRegister.set(false);
        if (this.baseline && this.dirty()) {
          this.changed.set(true);
          return;
        }
        this.baseline = stamp;
        this.clearForm();
      });
    });
    effect(() => {
      this.busy();
      this.uncertain();
      this.conflict();
      untracked(() => {
        this.reviewedFact.set(false);
        this.reviewedRegister.set(false);
      });
    });
  }
  private clearForm() {
    this.recheck.set(false);
    this.form.set(blankFact());
    this.targetId.set('');
    this.correctionKind.set('');
    this.correctionReason.set('');
    this.voidSource.set('');
    this.voidReference.set('');
    this.voidEffectiveAt.set('');
    this.reviewResult.set('');
    // The note for the result chosen for them (Matched, when the portal already holds relief), ready to save.
    this.lastAutoNote = untracked(() => this.autoNote());
    this.reviewReference.set(this.lastAutoNote);
    this.reviewedFact.set(false);
    this.reviewedRegister.set(false);
    this.dirty.set(false);
    this.changed.set(false);
  }
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    this.baseline = this.stamp(this.context());
    this.clearForm();
    this.mode.set('add');
  }
  acknowledgeRecorded(c: CoverageContextR3) {
    if (c.intake_id !== this.context().intake_id) return;
    this.baseline = this.stamp(c);
    this.clearForm();
    this.mode.set('add');
    this.formOpen.set(false);
  }
  update(key: keyof FactForm, value: string) {
    if (this.locked()) return;
    this.form.update((f) => ({ ...f, [key]: value, ...(key === 'link' ? { assistanceKey: '' } : {}) }));
    this.dirty.set(true);
    this.reviewedFact.set(false);
    this.reviewedRegister.set(false);
  }
  updateText(
    key: 'correctionReason' | 'voidSource' | 'voidReference' | 'voidEffectiveAt' | 'reviewResult' | 'reviewReference',
    value: string,
  ) {
    if (this.locked()) return;
    if (key === 'reviewResult') {
      if (!['', 'confirmed_no_records', 'reconciled_records'].includes(value)) return;
      this.reviewResult.set(value as '' | 'confirmed_no_records' | 'reconciled_records');
    } else this[key].set(value);
    this.dirty.set(true);
    this.reviewedFact.set(false);
    this.reviewedRegister.set(false);
  }
  startAdd() {
    if (this.locked()) return;
    this.clearForm();
    this.mode.set('add');
    this.formOpen.set(true);
  }
  /** When a center recorded help for this family (R1, 25 Dec 2026), or '' for relief the portal already counts. */
  centerHelp(s: T.CoverageSource) {
    return centerHelpAt(s);
  }
  /** The record being typed is a center's own, and the server takes 0 for it: help that was none of this item. */
  readonly noneAllowed = computed(() => noneOfItem(this.context(), this.sources(), this.form().externalKey.trim()));
  /** 0 can be the answer for this center record, so its line says so before the form is opened. */
  noneFor(s: T.CoverageSource) {
    return noneOfItem(this.context(), this.sources(), s.reference ?? '');
  }
  /** What a list record says the family got; a center's help that was none of this item reads so, never "0 pack". */
  entryAmount(entry: T.CoverageEntry) {
    return entry.state === 'current' && /^0(\.0+)?$/.test(entry.quantity)
      ? 'None of it was ' + this.context().scope.item.label
      : qtyUnit(entry.quantity, entry.unit.unit_code);
  }
  /** That help is on a relief list: a current list record carries its reference. */
  matched(s: T.CoverageSource) {
    return this.entries().some((e) => e.state === 'current' && e.external_record_key === s.reference);
  }
  /** Center help still waits to be matched, so the lists open by themselves. */
  readonly toMatch = computed(() => this.portalRelief().some((s) => !!this.centerHelp(s) && !this.matched(s)));
  /** The add form with everything the center's record already says; the amount, the stage and the proof stay for the person. */
  startMatch(s: T.CoverageSource) {
    if (this.locked() || !s.reference || !this.centerHelp(s)) return;
    this.startAdd();
    const lists = this.sources().filter((x) => x.kind === 'reviewed_centre_register' && x.status !== 'unavailable'),
      // The server compares the time to the whole second.
      given = manilaInput(Math.floor(Date.parse(this.centerHelp(s)) / 1000) * 1000);
    this.form.update((f) => ({
      ...f,
      source: lists.length === 1 ? lists[0].source_id : '',
      externalKey: s.reference!,
      link: 'new',
      occurredAt: given,
      effectiveAt: given,
    }));
  }
  /** Closes the add or correct form without saving: what was typed in it is cleared, the check result below is kept. */
  closeForm() {
    this.form.set(blankFact());
    this.targetId.set('');
    this.correctionKind.set('');
    this.correctionReason.set('');
    this.voidSource.set('');
    this.voidReference.set('');
    this.voidEffectiveAt.set('');
    this.reviewedFact.set(false);
    this.mode.set('add');
    this.formOpen.set(false);
  }
  startCorrection(entry: T.CoverageEntry) {
    if (this.locked() || !this.canCorrect(entry)) return;
    this.clearForm();
    this.mode.set('correct');
    this.formOpen.set(true);
    this.targetId.set(entry.id);
  }
  chooseCorrection(value: string) {
    if (this.locked() || !['', 'replace', 'void'].includes(value)) return;
    this.correctionKind.set(value as '' | 'replace' | 'void');
    this.dirty.set(true);
    this.reviewedFact.set(false);
  }
  canCorrect(entry: T.CoverageEntry) {
    const source = this.sources().find((x) => x.source_id === entry.provenance.source.source_id);
    return (
      this.context().capabilities.correct_entry.allowed && entry.state === 'current' && !!source && source.kind !== 'authoritative_system'
    );
  }
  private expected() {
    const c = this.context();
    return {
      expected_intake_version: c.intake_version,
      expected_operation_version: c.operation_version,
      scope_id: c.scope.id,
      expected_scope_version: c.scope.version,
      expected_identity_fingerprint: c.scope.target.identity_fingerprint,
      expected_generation: c.generation,
    };
  }
  private withinSource(iso: string, source: T.CoverageSource) {
    return Date.parse(iso) >= Date.parse(source.interval.starts_at) && Date.parse(iso) <= Date.parse(source.interval.ends_at);
  }
  private fact(): AddCoverageEntryR2['fact'] {
    const f = this.form(),
      source = this.source()!;
    return {
      source: { source_id: source.source_id, source_version: source.source_version },
      external_record_key: f.externalKey.trim(),
      assistance_key: f.link === 'new' ? null : f.assistanceKey,
      reference: f.reference.trim(),
      quantity: f.quantity,
      unit: structuredClone(this.context().scope.item.unit),
      stage: f.stage as 'issued' | 'received',
      occurred_at: coverageLocalTime(f.occurredAt)!,
      effective_at: coverageLocalTime(f.effectiveAt)!,
    };
  }
  submitFact() {
    if (!this.canSubmitFact()) return;
    if (this.mode() === 'add') {
      this.action.emit({ kind: 'add_entry', fields: { ...this.expected(), fact: this.fact() } });
      return;
    }
    const target = this.target()!;
    this.action.emit({
      kind: 'correct_entry',
      entry_id: target.id,
      fields: {
        ...this.expected(),
        expected_entry_version: target.version,
        reason: this.correctionReason().trim(),
        correction:
          this.correctionKind() === 'replace'
            ? { kind: 'replace', fact: this.fact() }
            : { kind: 'void', provenance: this.voidProvenance()! },
      },
    });
  }
  /** Relief the portal holds for this family in this operation that was cancelled: nothing was given (owner, 17 Dec 2026). */
  private cancelledOnly = computed(
    () =>
      this.entries().every((e) => e.state !== 'current') &&
      this.portalRelief().length > 0 &&
      this.portalRelief().every((s) => /^cancelled · /.test(s.provenance_label ?? '')),
  );
  /** The system's answer to "Has this family already received relief in this operation?", in plain words. */
  readonly answer = computed<{ kind: 'none' | 'cancelled' | 'given'; title: string; sub: string }>(() => {
    const sys = this.systemRelief();
    if (!this.hasKnownRecords())
      return {
        kind: 'none',
        title: 'No relief yet in this operation',
        // Ella (22 Dec 2026): relief from another operation, which step 2 names, is named here too, so the steps agree.
        sub:
          sys.state === 'given' && !sys.here
            ? `Nothing was found for this family in this operation. ${sys.text} ${this.systemCount()} Confirm to go on to the decision.`
            : 'Nothing was found for this family in this operation. Confirm to go on to the decision.',
      };
    if (this.cancelledOnly())
      return {
        kind: 'cancelled',
        title: 'No relief yet in this operation',
        sub: 'An earlier request for this family was cancelled, so nothing was given. Confirm to go on to the decision.',
      };
    const first = this.portalRelief().find((s) => !/^cancelled · /.test(s.provenance_label ?? '')),
      line = first ? this.listName(first) + (this.portalAmount(first) ? ' · ' + this.portalAmount(first) : '') : 'A paper list record';
    return {
      kind: 'given',
      title: 'Already received relief in this operation',
      sub: line + '. Confirm and continue: the next step says whether this family can still get relief in this operation.',
    };
  });
  /** Everything that stops saving, except the tick: pressing Confirm is the person saying they checked. */
  readonly confirmBlocker = computed(() => {
    const b = this.reviewBlocker();
    return b && !/^Tick the box/.test(b) ? b : '';
  });
  confirm() {
    if (this.locked() || !this.canConfirm()) return;
    this.autoFor = this.context().intake_id;
    this.reviewedRegister.set(true);
    this.review();
  }
  review() {
    if (!this.canReview()) return;
    this.action.emit({
      kind: 'review',
      fields: {
        ...this.expected(),
        expected_source_inventory_hash: this.context().source_inventory_hash,
        reviewed_sources: this.sources().map((x) => ({ source_id: x.source_id, source_version: x.source_version })),
        result: this.result() as 'confirmed_no_records' | 'reconciled_records',
        reference: this.reviewReference().trim(),
      },
    });
  }
  sourceKind(kind: T.CoverageSource['kind']) {
    return {
      authoritative_system: 'Portal records',
      reviewed_family_register: 'Family relief list',
      reviewed_centre_register: 'Evacuation center relief list',
    }[kind];
  }
  /** A list's name in plain words; the portal's own lists are told apart instead of all reading "Portal records". */
  listName(s: T.CoverageSource) {
    if (s.kind !== 'authoritative_system') return this.sourceKind(s.kind) + (s.centre ? ' · ' + s.centre.label : '');
    if (s.reference === 'normal-local-S05-S06') return 'Family and center history';
    const claim = /^(\w+) · ([^;]+);/.exec(s.provenance_label ?? '');
    if (claim) return 'Relief from another request';
    if ((s.provenance_label ?? '').startsWith('S06 assistance')) return 'Relief given at a center';
    return this.sourceKind(s.kind);
  }
  /** What a portal record holds, such as "1.25 kg · Approved", or empty when the list does not say. */
  portalAmount(s: T.CoverageSource) {
    const claim = /^(\w+) · ([^;]+);/.exec(s.provenance_label ?? '');
    if (!claim) return '';
    const state = this.stageLabel(claim[1] as DistributionPhase);
    const said = /^(\d+(?:\.\d+)?) (.+)$/.exec(claim[2].trim());
    const amount = said ? qtyUnit(said[1], said[2]) : claim[2].trim();
    return amount + ' · ' + (state ?? claim[1]);
  }
  sourceStatus(status: T.CoverageSource['status']) {
    return { available: 'Read by the system', unavailable: 'Cannot be read', unreviewed: 'Paper list: check it by hand' }[status];
  }
  entryState(state: T.CoverageEntry['state']) {
    return { current: 'Current', superseded: 'Replaced by a correction', void: 'Removed as a mistake' }[state];
  }
  /** A server reason or gap in plain words, chosen by its code. */
  readonly text = reasonText;
  readonly stageLabel = distributionPhaseLabel;
  readonly tone = reliefStageTone;
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
}
