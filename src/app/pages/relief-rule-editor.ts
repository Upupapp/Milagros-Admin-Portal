import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { reliefCatalogueShown } from '../core/relief-catalogue-access';
import { ManilaPipe } from '../core/dates';
import { Icon } from '../core/ui';
import { revealRefusals } from './reveal-alert';
import { FormsModule } from '@angular/forms';
import { blankRuleDraft, completeRuleMaterial, holdHoursProblem, hoursToSeconds, ruleDraftProblems } from '../core/relief-rule-editor';
import type { RuleEditorContext, RuleEditorDraft } from '../core/relief-rule-editor';
import { ruleDraftToForm, ruleFormToDraft } from '../core/relief-rule-form';
import { qtyUnit, unitFor, unitName } from '../core/relief-qty';
import { RELIEF_STEPS } from './live/relief-kit';
export type RuleEditorIntent =
  | { kind: 'save'; draft: RuleEditorDraft; expected_version: number; expected_material_version: number }
  | { kind: 'publish'; expected_version: number; expected_material_version: number; reviewed_material_hash: string }
  | { kind: 'revoke'; expected_version: number; reason: string }
  | { kind: 'refresh' | 'recover' | 'compare' | 'impact' };
const RULE_PARTS = [
  { key: 'get', label: 'What families get' },
  { key: 'app', label: 'Resident app' },
  { key: 'handout', label: 'Hand out' },
  { key: 'publish', label: 'Publish' },
] as const;
type RulePart = (typeof RULE_PARTS)[number]['key'];
/**
 * The allowance a new rule starts with: the owner's (D3, relief plan of 18 Dec 2026): every 7 days, 3 in an evacuation
 * centre. DR-46 (24 Dec 2026) found the DSWD basis is a food pack "good for 2 days" for a family of 5, with more for
 * larger families on the LSWDO's assessment (DSWD AO 02 s.2021, p. 6); changing the owner's default is the owner's call,
 * so the form only shows that basis beside the boxes, and the large-family extra is left for staff to set.
 */
export const RELIEF_DEFAULTS = { days: 7, evacuationDays: 3 } as const;

@Component({
  selector: 'app-relief-rule-editor',
  imports: [ManilaPipe, FormsModule, Icon],
  templateUrl: './relief-rule-editor.html',
  styleUrl: './relief-rule-editor.css',
  styles: [RELIEF_STEPS],
})
export class ReliefRuleEditor {
  /** "1 pack", "2 packs" (core/relief-qty). */
  protected readonly qtyUnit = qtyUnit;
  protected readonly unitName = unitName;
  /** Can open More › Operations and Warehouses & items (the More menu's own check): a hint names them only then. */
  protected readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  readonly context = input.required<RuleEditorContext>();
  readonly busy = input(false);
  readonly error = input('');
  readonly uncertain = input('');
  /** The change of another program waits to be checked: the page above says so, and nothing is saved here until then. */
  readonly blocked = input(false);
  readonly conflict = input(false);
  /** Relief plan 4.2: the requests "Stop giving relief now" would affect, read when staff open it. */
  readonly impact = input<{ approved: number; released: number; under_review: number; waiting: number } | null>(null);
  /** The count of families a stop affects couldn't be read: say so, with Try again, instead of "Counting…" for good. */
  readonly impactFailed = input(false);
  /**
   * Matrix S S7.13 (25 Dec 2026): opened from an operation's Add a program (`?operation=`), the allowance starts with that
   * operation chosen, once, when it is open for the program; a reference written for another operation is cleared, as New
   * operation does (G3.2). Saving and publishing it stay the person's own steps.
   */
  readonly operation = input('');
  private operationApplied = false;
  /**
   * Edge matrix J30 (24 Dec 2026): what was typed in "Hours to hold it", with the seconds it gave. The box keeps the
   * typed text ("1.5" never turns into 0.000416…) while the draft holds seconds, the unit the server takes.
   */
  private readonly typedHours = signal<{ text: string; seconds: string } | null>(null);
  /** Reservation hold in hours, as staff say it (the form keeps seconds). */
  protected hours() {
    const raw = this.draft().seconds,
      typed = this.typedHours();
    if (typed && typed.seconds === raw) return typed.text;
    // A saved whole number of seconds reads as hours; anything else was kept as it was typed.
    return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? String(Number(raw) / 3600) : raw;
  }
  protected setHours(v: string) {
    const seconds = hoursToSeconds(v) ?? v.trim();
    this.typedHours.set({ text: v, seconds });
    this.update('seconds', seconds);
  }
  /**
   * Choosing a period fills the defaults; each stays editable and a value already typed is kept:
   * - every 7 days outside a centre, counted from receipt (owner, D3);
   * - every 3 days in an evacuation centre (owner, D3). The DSWD basis (DR-46) is shown beside the boxes, not filled in.
   */
  protected setPeriod(v: string) {
    this.update('allowancePeriod', v);
    const d = this.draft();
    if (v === 'rolling_days' && !d.allowanceDays) this.update('allowanceDays', String(RELIEF_DEFAULTS.days));
    if (v === 'rolling_days' && !d.allowanceEvacDays) this.update('allowanceEvacDays', String(RELIEF_DEFAULTS.evacuationDays));
    if (v && !d.allowanceCountFrom) this.update('allowanceCountFrom', 'received');
  }
  readonly action = output<RuleEditorIntent>();
  readonly draft = signal<RuleEditorDraft>(blankRuleDraft());
  readonly dirty = signal(false);
  readonly reviewed = signal(false);
  readonly revokeReason = signal('');
  readonly changed = signal(false);
  /** Owner (17 Dec 2026): the rule in four short parts instead of one long form. Hidden parts stay in the page. */
  readonly parts = RULE_PARTS;
  readonly part = signal<RulePart>('get');
  readonly nextPart = computed(() => this.parts[this.parts.findIndex((p) => p.key === this.part()) + 1] ?? null);
  readonly unitWord = computed(() => {
    const unit = this.context().items.find((item) => item.id === this.draft().item)?.unit.unit_code;
    return unit ? ` (${unitName(unit)})` : '';
  });
  /** ", in packs" after "Extra for a large family", from the chosen item's unit (19 Dec 2026: no "(pack) (Optional)"). */
  readonly inUnits = computed(() => {
    const unit = this.context().items.find((item) => item.id === this.draft().item)?.unit.unit_code;
    return unit ? ', in ' + unitFor(2, unitName(unit)) : '';
  });
  readonly problems = computed(() => ruleDraftProblems(this.draft(), this.context()));
  /**
   * Matrix G J30.2 (24 Dec 2026): a hold time typed that is not hours above 0 ("0", "abc") gets its line at the box, and
   * Save changes waits for it. A box left empty is an unfinished part: it can be saved, and step 4 lists it.
   */
  readonly hoursProblem = computed(() => (this.draft().seconds.trim() ? holdHoursProblem(this.draft()) : ''));
  /** The server's "still to fix" lines that the list above doesn't already say. */
  readonly serverMissing = computed(() => (this.context().record?.missing ?? []).filter((m) => !this.problems().includes(m)));
  /**
   * G3.3: "already live" only when the saved draft is the published one; a saved change waits to be published.
   */
  readonly live = computed(() => {
    const r = this.context().record;
    return (
      r?.state === 'published' &&
      !!r.active &&
      r.active.material_hash === r.reviewed_material_hash &&
      !this.problems().length &&
      !r.missing.length &&
      r.active.cycle_open !== false
    );
  });
  readonly material = computed(() => completeRuleMaterial(this.draft(), this.context()));
  readonly locked = computed(
    () => this.busy() || !!this.uncertain() || this.blocked() || this.conflict() || this.changed() || !this.context().assignment,
  );
  readonly canPublish = computed(
    () =>
      !this.locked() &&
      !this.dirty() &&
      this.reviewed() &&
      this.context().capabilities.publish &&
      !!this.context().record?.draft &&
      /^[a-f0-9]{64}$/.test(this.context().record?.reviewed_material_hash ?? '') &&
      this.context().record?.missing.length === 0 &&
      this.problems().length === 0,
  );
  private baseline = '';
  constructor() {
    revealRefusals(() => this.error());
    effect(() => {
      const context = this.context(),
        stamp = JSON.stringify([context.program.key, context.record, context.assignment, context.capabilities]);
      untracked(() => {
        if (stamp === this.baseline) return;
        this.reviewed.set(false);
        if (this.baseline && this.dirty()) {
          this.changed.set(true);
          return;
        }
        this.baseline = stamp;
        this.draft.set(structuredClone(context.record?.draft ?? blankRuleDraft()));
        this.dirty.set(false);
        this.revokeReason.set('');
        this.changed.set(false);
        this.chooseOperation();
      });
    });
    effect(() => {
      this.busy();
      this.uncertain();
      this.conflict();
      untracked(() => this.reviewed.set(false));
    });
  }
  /** Chooses the operation the page was opened for (`operation`), once, when the program can use it. */
  private chooseOperation() {
    const op = this.operation();
    if (this.operationApplied || !op) return;
    this.operationApplied = true;
    if (this.draft().cycle === op || !this.context().cycles.some((c) => c.id === op && c.active !== false)) return;
    this.update('cycle', op);
    if (this.draft().supportingReference) this.update('supportingReference', '');
  }
  update(key: keyof RuleEditorDraft, value: string) {
    if (this.locked() || !this.context().capabilities.save) return;
    this.draft.update((draft) => ({ ...draft, [key]: value }));
    this.dirty.set(true);
    this.reviewed.set(false);
  }
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    const context = this.context();
    this.baseline = JSON.stringify([context.program.key, context.record, context.assignment, context.capabilities]);
    this.draft.set(structuredClone(context.record?.draft ?? blankRuleDraft()));
    this.dirty.set(false);
    this.changed.set(false);
    this.reviewed.set(false);
    this.revokeReason.set('');
  }
  acknowledgeSave(context: RuleEditorContext) {
    // Compare with what the save sent (ruleDraftToForm fills the one batch rule), field by field: the server's copy of
    // the draft comes back in its own field order (19 Dec 2026: every first save was shown as "A newer version").
    if (
      context.program.key !== this.context().program.key ||
      !context.record?.draft ||
      !sameDraft(ruleFormToDraft(ruleDraftToForm(this.draft())), context.record.draft)
    )
      return;
    this.baseline = JSON.stringify([context.program.key, context.record, context.assignment, context.capabilities]);
    this.dirty.set(false);
    this.changed.set(false);
    this.reviewed.set(false);
  }
  save() {
    if (this.locked() || !this.context().capabilities.save || !this.dirty() || this.hoursProblem()) return;
    this.action.emit({
      kind: 'save',
      draft: structuredClone(this.draft()),
      expected_version: this.context().record?.version ?? 0,
      expected_material_version: this.context().record?.material_version ?? 0,
    });
  }
  publish() {
    const record = this.context().record;
    if (!this.canPublish() || !record?.reviewed_material_hash) return;
    this.action.emit({
      kind: 'publish',
      expected_version: record.version,
      expected_material_version: record.material_version,
      reviewed_material_hash: record.reviewed_material_hash,
    });
  }
  revoke() {
    const record = this.context().record;
    if (
      this.locked() ||
      !this.context().capabilities.revoke ||
      record?.state !== 'published' ||
      !this.reviewed() ||
      !this.revokeReason().trim() ||
      this.revokeReason().length > 2000
    )
      return;
    this.action.emit({ kind: 'revoke', expected_version: record.version, reason: this.revokeReason().trim() });
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
}

/** Two drafts hold the same values, whatever their field order. */
function sameDraft(a: RuleEditorDraft, b: RuleEditorDraft) {
  const x = a as unknown as Record<string, unknown>,
    y = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => (x[k] ?? '') === (y[k] ?? ''));
}
