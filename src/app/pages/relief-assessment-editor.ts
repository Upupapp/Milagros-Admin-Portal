import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { AccessService } from '../core/access';
import { Icon } from '../core/ui';
import { revealRefusals } from './reveal-alert';
import { ManilaPipe, daysAgo, fmtDate } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { exactDecimalEquivalent, exactDecimalValid } from '../core/relief-stock-api';
import type { Unit } from '../core/relief-stock-api';
import type { EligibilityResult, MapIntakeForAssessment } from '../core/relief-program-proposal';
import { openingTime, reasonText } from '../core/relief-reason-text';
import { typedPart } from '../core/typed-work';
import { qtyUnit } from '../core/relief-qty';

/** A program's relief operations; without a list from the server, its own cycle and rule are the one choice. */
function operationsOf(p: ReliefAssessmentContext['programs'][number]): AssessmentOperation[] {
  return p.operations?.length
    ? p.operations
    : [
        {
          id: p.cycle.id,
          label: p.cycle.label,
          latest: true,
          rule_id: p.rule_id,
          rule_version: p.rule_version,
          items: p.items,
          last_pack: null,
        },
      ];
}

export interface AssessmentItem {
  id: string;
  label: string;
  unit: Unit;
  rule?: { kind: 'exact' | 'maximum'; amount: string } | null;
}
/** A pack the family got (received) or was approved for, on a Manila day. */
export interface AssessmentPack {
  date: string;
  quantity: string;
  unit_code: string;
  received: boolean;
}
export interface AssessmentOperation {
  id: string;
  label: string;
  latest: boolean;
  rule_id: string;
  rule_version: number;
  items: AssessmentItem[];
  last_pack: AssessmentPack | null;
  /** When it opens: nothing can be approved for it before. */
  opens_at?: string;
  /** Its allowance was published before the program's last change: nothing can be saved from it until it is published again. */
  renew?: boolean;
  /** The day it ended. Nothing can be approved from it; a request with no choice yet goes into it only to be declined. */
  ended_on?: string;
  /** It ended, and an older server takes no request into it any more, not even to be declined. */
  shut?: boolean;
}
/** UI-owned labelled options. Exact normal transport is coordinated separately with backend. */
export interface ReliefAssessmentContext {
  request: { id: string; version: number; family_label: string; need: string; stage: 'requested' | 'under_review' };
  separate_coverage_review?: boolean;
  actor_label: string;
  assignment: { id: string; version: number; label: string } | null;
  programs: {
    key: string;
    label: string;
    rule_id: string;
    rule_version: number;
    cycle: { id: string; label: string };
    /** rule: the published amount for this item, used to fill in the quantity (owner, 17 Dec 2026: fill in what can be). */
    items: AssessmentItem[];
    /**
     * Ella (20 Dec 2026): the relief operations still open that the request can go into, the newest first, each with
     * the family's last pack in it. Without them, the program's own cycle, rule and items are the one choice.
     */
    operations?: AssessmentOperation[];
    /** The family's last pack from any relief operation of the program, and that operation's name. */
    last_pack?: (AssessmentPack & { operation: string | null }) | null;
  }[];
  mapped: {
    program_key: string;
    rule_version: number;
    cycle_id: string;
    item_id: string;
    unit: Unit;
    quantity: string;
    /** The names it was saved with, for a program, operation or item that is no longer offered. */
    program_label?: string;
    cycle_label?: string;
    item_label?: string;
  } | null;
  identity: { status: 'current' | 'needs_verification'; source_label: string | null; checked_at: string | null; reasons: string[] };
  coverage: {
    status: 'current' | 'unknown' | 'overlap' | 'changed';
    includes_family_and_centre: boolean;
    binding: string | null;
    checked_at: string | null;
    reasons: string[];
    entries: {
      id: string;
      target_label: string;
      target_kind: 'family' | 'person' | 'centre';
      quantity: string;
      unit_code: string;
      stage: string;
    }[];
  };
  evaluation: (EligibilityResult & { binding: string; valid_until?: string | null }) | null;
  capabilities: { map: boolean; evaluate: boolean; reasons: string[] };
  server_time: string;
}
/** Why What to give is chosen again: its operation ended, its program was archived, or something it was matched to changed. */
export type GiveAgain = '' | 'ended' | 'archived' | 'changed';
export type AssessmentEditorIntent =
  | { kind: 'map'; fields: Omit<MapIntakeForAssessment, 'contract' | 'client_uuid' | 'attempt_id'> }
  | { kind: 'evaluate' | 'coverage' | 'refresh' | 'compare' | 'recover' };
@Component({
  selector: 'app-relief-assessment-editor',
  host: { '[class.embedded]': 'embedded()' },
  imports: [ManilaPipe, FormsModule, Icon],
  templateUrl: './relief-assessment-editor.html',
  styleUrl: './relief-rule-editor.css',
})
export class ReliefAssessmentEditor {
  private readonly accessService = inject(AccessService);
  /** The Super Admin, signed in as themselves, has every relief office (super-admin-relief.ts): that is never what is missing. */
  protected readonly superAdmin = computed(() => !!this.accessService.signedIn()?.superAdmin && !this.accessService.viewingAs());
  protected readonly qu = qtyUnit;
  readonly context = input.required<ReliefAssessmentContext>();
  /** Redesign A (16 Dec 2026): inside the request page's step card, which already names the family and the step. */
  readonly embedded = input(false);
  /** Practice of 26 Dec 2026: the saved choice can't be given any more, so the form opens at once instead of a green "Saved". */
  readonly again = input<GiveAgain>('');
  readonly busy = input(false);
  readonly uncertain = input('');
  /** The choice of another request waits to be checked: the page above says so, and nothing is saved here until then. */
  readonly blocked = input(false);
  readonly conflict = input(false);
  readonly error = input('');
  /** When the program choice was saved in this visit, and its support reference (designer, 15 Dec 2026). */
  readonly savedAt = input<string | null>(null);
  readonly savedRef = input<string | null>(null);
  readonly action = output<AssessmentEditorIntent>();
  readonly programKey = signal('');
  readonly itemId = signal('');
  readonly quantity = signal('');
  readonly dirty = signal(false);
  readonly changed = signal(false);
  private baseline = '';
  readonly program = computed(() => this.context().programs.find((program) => program.key === this.programKey()) ?? null);
  /** Ella (20 Dec 2026): the relief operation the request goes into; the newest is picked for staff. */
  readonly cycleId = signal('');
  readonly operations = computed(() => {
    const p = this.program();
    return p ? operationsOf(p) : [];
  });
  readonly operation = computed(() => this.operations().find((o) => o.id === this.cycleId()) ?? null);
  readonly item = computed(() => this.operation()?.items.find((item) => item.id === this.itemId()) ?? null);
  /** 26 Dec 2026: the day the chosen operation ended ('' while it runs). It stays listed: a leftover request goes into it to be declined. */
  readonly endedOn = computed(() => {
    const at = this.operation()?.ended_on;
    return at ? fmtDate(at) : '';
  });
  /** The request is in this ended operation already: saving it once more would only lead back here. */
  readonly sameEnded = computed(() => !!this.endedOn() && this.context().mapped?.cycle_id === this.cycleId());
  /**
   * What can still be done with an ended operation chosen: first where relief can be given now (another program may be running
   * while the family's own has ended), then the decline. An older server takes nothing into an ended one.
   */
  protected readonly endedText = computed(() => {
    const day = this.endedOn(),
      c = this.context();
    if (!day) return '';
    const left = c.programs.flatMap((p) => operationsOf(p)).filter((o) => !o.ended_on),
      give = left.some((o) => !this.notOpenYet(o))
        ? 'choose a program or an operation that is running now'
        : left.length
          ? 'choose the one that opens next'
          : '',
      start = `This relief operation ended on ${day}, so nothing can be approved from it.`;
    if (this.sameEnded())
      return `${start} To give relief, ${give || 'ask whoever manages relief operations to start a new one'}. Or decline the request in step 4.`;
    if (this.operation()!.shut)
      return give
        ? `${start} Nothing can be saved into it either. To give relief, ${give}.`
        : `${start} Nothing can be saved into it either, so the request waits until a new relief operation is started: ask whoever manages relief operations.`;
    return `${start} To give relief, ${give || 'a new relief operation has to be started first'}. Save this one only to decline the request in step 4.`;
  });
  private notOpenYet(o: { opens_at?: string | null }) {
    return Date.parse(o.opens_at ?? '') > Date.parse(this.context().server_time);
  }
  /** The chosen operation opens on a later day, said here, before the request is matched to it ('' when open). */
  readonly opensOn = computed(() => {
    const at = this.operation()?.opens_at;
    return at && Date.parse(at) > Date.parse(this.context().server_time) ? openingTime(at) : '';
  });
  /** The operation picked for staff: the newest one open now, else the next to open; an ended one only when none is left. */
  private readonly best = computed(() => {
    const now = Date.parse(this.context().server_time),
      all = this.operations(),
      running = all.filter((o) => !o.ended_on),
      open = running.filter((o) => !(Date.parse(o.opens_at ?? '') > now)),
      ops = open.length ? open : running.length ? running : all;
    return ops.find((o) => o.latest) ?? ops[0] ?? null;
  });
  /** Under the list of operations: which one was picked, and why. An ended one and one that opens later have their own line. */
  protected readonly operationHint = computed(() => {
    const op = this.operation(),
      best = this.best();
    if (!op || this.endedOn() || this.opensOn()) return '';
    if (op.id !== best?.id) return "An earlier operation is chosen. Keep it only if the family's relief belongs there.";
    if (op.latest) return "The newest is picked. Choose an earlier one that is still open only if the family's relief belongs there.";
    const next = this.operations().find((o) => o.latest && !o.ended_on)?.opens_at;
    return 'The one running now is picked.' + (next ? ` The newest opens on ${openingTime(next)}.` : '');
  });
  /** What the family already got, shown under the operation so staff see it before they choose (Ella, 20 Dec 2026). */
  readonly pastNotice = computed(() => {
    const op = this.operation(),
      p = this.program();
    if (!op || !p) return null;
    const when = (d: string) => `${daysAgo(d, this.context().server_time) || 'on'} (${fmtDate(d)})`;
    if (op.last_pack)
      return {
        here: true,
        text: op.last_pack.received
          ? `This family already got relief in this relief operation: ${qtyUnit(op.last_pack.quantity, op.last_pack.unit_code)}, ${when(op.last_pack.date)}.`
          : `This family was already approved for relief in this relief operation: ${qtyUnit(op.last_pack.quantity, op.last_pack.unit_code)}, ${when(op.last_pack.date)}. It is not collected yet.`,
      };
    const last = p.last_pack;
    if (!last) return null;
    return {
      here: false,
      text: `Their last relief from ${p.label}: ${qtyUnit(last.quantity, last.unit_code)}, ${when(last.date)}${last.operation ? ', in ' + last.operation : ''}${last.received ? '' : ', approved and not collected yet'}.`,
    };
  });
  readonly locked = computed(
    () => this.busy() || !!this.uncertain() || this.blocked() || this.conflict() || this.changed() || !this.context().assignment,
  );
  readonly valid = computed(
    () =>
      !!this.program() &&
      !!this.operation() &&
      !!this.item() &&
      !this.operation()!.renew &&
      !this.operation()!.shut &&
      !this.sameEnded() &&
      exactDecimalValid(this.quantity(), this.item()!.unit.precision) &&
      !this.allowanceProblem(),
  );
  /**
   * Matrix G J28.3 (24 Dec 2026): the program's allowance for the item, checked before Save, so a quantity the server
   * would refuse is named here instead (it gives exactly N, or at most N, per family).
   */
  readonly allowanceProblem = computed(() => {
    const item = this.item(),
      q = this.quantity(),
      rule = item?.rule;
    if (!item || !rule || !exactDecimalValid(q, item.unit.precision) || !exactDecimalValid(rule.amount, item.unit.precision)) return '';
    const amount = qtyUnit(rule.amount, item.unit.unit_code);
    if (rule.kind === 'exact')
      return exactDecimalEquivalent(q, rule.amount, item.unit.precision)
        ? ''
        : `This program gives exactly ${amount} per family. Enter ${rule.amount}.`;
    return Number(q) > Number(rule.amount) ? `This program gives at most ${amount} per family. Enter ${rule.amount} or less.` : '';
  });
  /** Matrix G J28.2: what still stops Save, in words, so the button is never grey without a reason ('' when ready). */
  readonly saveBlocker = computed(() => {
    if (this.locked() || !this.context().capabilities.map) return '';
    if (!this.program()) return 'Choose a program.';
    if (!this.operation()) return 'Choose the relief operation.';
    if (this.sameEnded()) return 'That relief operation has ended. Choose another one, or decline the request in step 4.';
    if (this.operation()!.shut) return 'That relief operation has ended.';
    if (this.operation()!.renew) return 'Its allowance has to be published again first.';
    if (!this.item()) return 'Choose an item.';
    if (!this.quantity().trim()) return 'Enter the quantity.';
    if (this.quantityProblem() || this.allowanceProblem()) return 'Fix the quantity above.';
    return '';
  });
  /** Edge matrix J28 (24 Dec 2026): why the quantity typed can't be saved, in words ('' while empty or when it can). */
  readonly quantityProblem = computed(() => {
    const item = this.item(),
      q: string = this.quantity();
    // Checked as a plain yes/no so the type guard doesn't narrow q to never below.
    const ok: boolean = !!item && !!q && exactDecimalValid(`${q}`, item.unit.precision);
    if (!item || !q || ok) return '';
    const p = item.unit.precision;
    if (q !== q.trim()) return 'Remove the spaces around the quantity.';
    if (q.includes(',')) return 'Write the quantity without commas, like 1000.';
    if (/^0\d/.test(q)) return 'Write the quantity without a 0 in front, like 5.';
    return p ? `Enter a number above 0 with at most ${p} decimal places.` : 'Enter a whole number above 0, like 2.';
  });
  /**
   * The saved program choice in words (designer, 15 Dec 2026): once saved, the step shows it, not an empty
   * form, and the form opens only to change it. Version numbers stay in Reference for support.
   */
  readonly saved = computed(() => {
    const c = this.context(),
      m = c.mapped;
    if (!m) return null;
    const program = c.programs.find((p) => p.key === m.program_key),
      operation = program ? operationsOf(program).find((o) => o.id === m.cycle_id) : undefined;
    const item = (operation?.items ?? program?.items)?.find((i) => i.id === m.item_id);
    return {
      program: program?.label ?? m.program_label ?? m.program_key,
      cycle: operation?.label ?? m.cycle_label ?? null,
      item: item ? `${item.label} (${item.unit.unit_code})` : m.item_label ? `${m.item_label} (${m.unit.unit_code})` : null,
      quantity: qtyUnit(m.quantity, m.unit.unit_code),
      ruleVersion: m.rule_version,
      itemVersion: m.unit.item_version,
    };
  });
  readonly editing = signal(false);
  /** The line above the form when the saved choice can't be given any more: what it was, and why ('' otherwise). */
  protected readonly againLine = computed(() => {
    const was = this.saved(),
      why = this.again(),
      c = this.context();
    if (!was || !why) return '';
    const before = `Chosen before: ${was.program}, ${c.mapped?.item_label ?? was.item ?? 'its item'}: ${was.quantity}.`,
      now = c.programs.find((p) => p.key === c.mapped?.program_key);
    const other = c.programs.length ? ' Choose another one.' : '',
      decline = ' To decline the request, go to step 4.';
    if (why === 'archived') return `${before} That program was archived.${other || decline}`;
    // Closed by hand, its program has nothing left to choose here; with none of them running, the line below says what to do.
    if (why === 'ended') {
      if (!now)
        return `${before} That relief operation has ended, and its program has no running one.${c.programs.length ? ' Choose another program, or decline the request in step 4.' : decline}`;
      // Saved into one that opens later, the request can't be declined before that day either.
      const left = operationsOf(now).filter((o) => !o.ended_on),
        next = left.some((o) => !this.notOpenYet(o))
          ? ' Choose the one now running.'
          : left.length
            ? ' The next one is not open yet: to decline the request now, do it in step 4 instead of saving here.'
            : '';
      return `${before} That relief operation has ended.${next}`;
    }
    if (!now) return `${before} That program gives no relief now.${other}`;
    if (operationsOf(now).every((o) => o.renew)) return before;
    return `${before} The family’s record, the program or its item changed since. Check it below and save it again.`;
  });
  constructor() {
    revealRefusals(() => this.error());
    typedPart(() => (this.dirty() ? [this.programKey(), this.cycleId(), this.itemId(), this.quantity()] : null));
    effect(() => {
      const stamp = this.stamp(this.context());
      untracked(() => {
        if (stamp === this.baseline) return;
        if (this.baseline && this.dirty()) {
          this.changed.set(true);
          return;
        }
        this.baseline = stamp;
        this.clearDraft();
      });
    });
  }
  /**
   * What the choice depends on, without when the server looked. Before 30 Dec 2026 the times counted too, so every second read
   * of the same request said "Newer details are available" and what was chosen had to be cleared to go on.
   */
  private stamp(c: ReliefAssessmentContext) {
    return JSON.stringify({
      ...c,
      server_time: null,
      identity: { ...c.identity, checked_at: null },
      coverage: { ...c.coverage, checked_at: null },
      evaluation: c.evaluation && { ...c.evaluation, evaluated_at: null, valid_until: null, binding: null },
    });
  }
  private clearDraft() {
    this.editing.set(false);
    this.programKey.set('');
    this.cycleId.set('');
    this.itemId.set('');
    this.quantity.set('');
    this.dirty.set(false);
    this.changed.set(false);
    // Flow 3 walk (17 Dec 2026): with one program open, it is chosen already, and so is its item when it has one.
    const programs = this.context().programs,
      was = this.again() ? this.context().mapped : null,
      kept = was ? programs.find((p) => p.key === was.program_key) : undefined;
    if (kept || programs.length === 1) {
      this.programKey.set((kept ?? programs[0]).key);
      this.pickNewest();
    }
    this.quantity.set(this.ruleQuantity());
    if (kept && was) this.keepChoice(was);
  }
  /** A choice that has to be saved again (26 Dec 2026) is filled in as it was, as far as it is still offered. */
  private keepChoice(was: NonNullable<ReliefAssessmentContext['mapped']>) {
    const same = this.operations().find((o) => o.id === was.cycle_id && !o.ended_on && o.items.some((i) => i.id === was.item_id));
    if (!same) return;
    this.cycleId.set(same.id);
    this.itemId.set(was.item_id);
    const rule = this.item()?.rule,
      precision = this.item()!.unit.precision;
    this.quantity.set(was.quantity);
    // An amount the allowance no longer takes gives way to the one it gives now.
    if (rule && (this.allowanceProblem() || !exactDecimalValid(was.quantity, precision))) this.quantity.set(rule.amount);
  }
  /** The newest relief operation is picked, and its item when it has one (Ella, 20 Dec 2026); see `best`. */
  private pickNewest() {
    this.cycleId.set(this.best()?.id ?? '');
    const items = this.operation()?.items ?? [];
    this.itemId.set(items.length === 1 ? items[0].id : '');
  }
  /** The amount the operation's rule gives for the chosen item: a fixed amount, or the most it allows. */
  private ruleQuantity() {
    return this.operation()?.items.find((i) => i.id === this.itemId())?.rule?.amount ?? '';
  }
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    this.baseline = this.stamp(this.context());
    this.clearDraft();
  }
  acknowledgeMapping(context: ReliefAssessmentContext) {
    const m = context.mapped;
    if (
      context.request.id !== this.context().request.id ||
      !m ||
      m.program_key !== this.programKey() ||
      m.cycle_id !== this.cycleId() ||
      m.item_id !== this.itemId() ||
      m.quantity !== this.quantity()
    )
      return;
    this.baseline = this.stamp(context);
    this.clearDraft();
  }
  /** Close the form and keep the saved program choice. */
  keepSaved() {
    if (this.busy()) return;
    this.clearDraft();
  }
  chooseProgram(value: string) {
    if (this.locked()) return;
    this.programKey.set(value);
    // Its newest operation, and an item when there is one (Flow 3 walk, 17 Dec 2026; Ella, 20 Dec 2026).
    this.pickNewest();
    this.quantity.set(this.ruleQuantity());
    this.dirty.set(true);
  }
  chooseOperation(value: string) {
    if (this.locked()) return;
    this.cycleId.set(value);
    const items = this.operation()?.items ?? [];
    this.itemId.set(items.length === 1 ? items[0].id : items.some((i) => i.id === this.itemId()) ? this.itemId() : '');
    this.quantity.set(this.ruleQuantity());
    this.dirty.set(true);
  }
  chooseItem(value: string) {
    if (this.locked()) return;
    this.itemId.set(value);
    this.quantity.set(this.ruleQuantity());
    this.dirty.set(true);
  }
  changeQuantity(value: string) {
    if (this.locked()) return;
    this.quantity.set(value);
    this.dirty.set(true);
  }
  map() {
    const c = this.context(),
      program = this.program(),
      operation = this.operation(),
      item = this.item();
    if (this.locked() || !c.capabilities.map || !this.valid() || !program || !operation || !item) return;
    this.action.emit({
      kind: 'map',
      fields: {
        intake_id: c.request.id,
        expected_intake_version: c.request.version,
        program_key: program.key,
        expected_rule_version: operation.rule_version,
        cycle_id: operation.id,
        lines: [{ item_id: item.id, unit: structuredClone(item.unit), quantity: this.quantity() }],
      },
    });
  }
  /** Flow 3 (14 Dec 2026): the next step after the program is saved is the past relief check. */
  coverage() {
    if (this.locked() || this.dirty() || !this.context().mapped) return;
    this.action.emit({ kind: 'coverage' });
  }
  evaluate() {
    if (this.locked() || this.dirty() || !this.context().capabilities.evaluate || !this.context().mapped) return;
    this.action.emit({ kind: 'evaluate' });
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  evaluationLabel(status: EligibilityResult['status']) {
    return {
      eligible: 'Eligible',
      ineligible: 'Not eligible',
      needs_configuration: 'Program allowance not set up yet',
      needs_verification: 'Needs checking first',
    }[status];
  }
  coverageLabel(status: ReliefAssessmentContext['coverage']['status']) {
    return {
      current: 'Checked',
      unknown: 'Not checked yet',
      overlap: 'Already received relief in this relief operation',
      changed: 'Changed since the last check',
    }[status];
  }
  /** A server reason in plain words, chosen by its code. */
  readonly text = reasonText;
}
