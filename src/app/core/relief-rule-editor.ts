import type { RuleMaterial } from './relief-program-proposal';
import { exactDecimalValid } from './relief-stock-api';

/** UI-owned draft, not a frozen wire DTO. Empty strings mean unconfigured, never a policy default. */
export interface RuleEditorDraft {
  eligibility: string;
  cycle: string;
  item: string;
  quantityKind: '' | 'exact' | 'maximum';
  quantity: string;
  citizenSelectable: '' | 'yes' | 'no';
  citizenQuantityMode: '' | 'no_quantity' | 'explicit_choices';
  citizenQuantities: string;
  coverage: '' | 'canonical_family' | 'canonical_person';
  repeat: '' | 'once_per_cycle' | 'within_published_quantity_cap';
  lifetime: '' | 'no_auto_expiry' | 'duration';
  seconds: string;
  expiry: '' | 'known_current_or_not_applicable';
  separateApproverIssuer: '' | 'yes' | 'no';
  separateIssuerReceiver: '' | 'yes' | 'no';
  receipt: '' | 'full_usable_only' | 'record_variance_for_assigned_resolution';
  delivery: '' | 'yes' | 'no';
  supportingReference: string;
  sourceNote: string;
  /** Relief plan 4.3: how often a family can get a pack; '' keeps the older repeat rule. */
  allowancePeriod: '' | 'rolling_days' | 'calendar_week' | 'calendar_month' | 'once_per_operation';
  allowanceDays: string;
  allowanceEvacDays: string;
  allowanceCountFrom: '' | 'received' | 'approved';
  allowanceCap: string;
  largeMin: string;
  largeExtra: string;
}
export interface RuleEditorContext {
  program: { key: string; label: string };
  actor: { person_id: string; label: string };
  assignment: { id: string; version: number; label: string } | null;
  eligibility: { key: string; label: string; service_version: number; window_version: number }[];
  cycles: { id: string; label: string; active?: boolean }[];
  items: { id: string; label: string; unit: RuleMaterial['items'][number]['unit']; active?: boolean }[];
  record: {
    id: string;
    version: number;
    material_version: number;
    state: 'draft' | 'published' | 'revoked';
    reviewed_material_hash: string | null;
    draft: RuleEditorDraft | null;
    missing: string[];
    published_at: string | null;
    active?: {
      revision: number;
      material_hash: string;
      published_at: string;
      item_label: string | null;
      quantity: string;
      unit_code: string;
      quantity_kind: 'exact' | 'maximum';
      cycle_label?: string | null;
      cycle_open?: boolean;
    } | null;
  } | null;
  capabilities: { save: boolean; publish: boolean; revoke: boolean; reasons: string[] };
  history: { id: string; actor_label: string; action: string; recorded_at: string; rule_version: number; outcome: string }[];
  server_time: string;
}
export const blankRuleDraft = (): RuleEditorDraft => ({
  eligibility: '',
  cycle: '',
  item: '',
  quantityKind: '',
  quantity: '',
  citizenSelectable: '',
  citizenQuantityMode: '',
  citizenQuantities: '',
  coverage: '',
  repeat: '',
  lifetime: '',
  seconds: '',
  expiry: '',
  separateApproverIssuer: '',
  separateIssuerReceiver: '',
  receipt: '',
  delivery: '',
  supportingReference: '',
  sourceNote: '',
  allowancePeriod: '',
  allowanceDays: '',
  allowanceEvacDays: '',
  allowanceCountFrom: '',
  allowanceCap: '',
  largeMin: '',
  largeExtra: '',
});
export const HOLD_HOURS = 'Enter the hours to hold it: a number above 0, such as 72 for three days or 1.5 for an hour and a half.';
/** Matrix G J30.2: the hold time's own line, at its box and before Save ('' when it is fine or not asked). */
export function holdHoursProblem(draft: Pick<RuleEditorDraft, 'lifetime' | 'seconds'>): string {
  return draft.lifetime === 'duration' && (!/^[1-9]\d*$/.test(draft.seconds) || !Number.isSafeInteger(Number(draft.seconds)))
    ? HOLD_HOURS
    : '';
}
/**
 * Edge matrix J30 (24 Dec 2026): "Hours to hold it" as typed ("72", "1.5", " 2 ") in whole seconds for the server, or
 * null when it is not a number of hours above 0 with at most two decimals (then the box keeps the typed text and the
 * rule's line asks for hours).
 */
export function hoursToSeconds(typed: string): string | null {
  const h = typed.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(h)) return null;
  const seconds = Math.round(Number(h) * 3600);
  return seconds > 0 && Number.isSafeInteger(seconds) ? String(seconds) : null;
}
const ruleChoices = (draft: RuleEditorDraft) =>
  draft.citizenQuantities
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean);
export function ruleDraftProblems(draft: RuleEditorDraft, context: RuleEditorContext): string[] {
  const problems: string[] = [],
    item = context.items.find((item) => item.id === draft.item);
  if (!context.eligibility.some((source) => source.key === draft.eligibility))
    problems.push('Choose a current published eligibility source.');
  if (!context.cycles.some((cycle) => cycle.id === draft.cycle && cycle.active !== false))
    problems.push('Choose a relief operation that is open.');
  if (!item || item.active === false) problems.push('Choose a current item and unit.');
  if (!draft.quantityKind) problems.push('Choose exact allocation or maximum quantity.');
  if (!item || !exactDecimalValid(draft.quantity, item.unit.precision))
    problems.push('Enter a positive exact quantity in the selected item precision.');
  if (!draft.citizenSelectable) problems.push('Choose whether this item is publicly selectable.');
  const choices = ruleChoices(draft);
  if (draft.citizenSelectable === 'yes' && !draft.citizenQuantityMode)
    problems.push('Choose whether the public item offers quantity choices.');
  if (
    draft.citizenSelectable === 'yes' &&
    draft.citizenQuantityMode === 'explicit_choices' &&
    (!choices.length || !item || choices.some((value) => !exactDecimalValid(value, item.unit.precision)))
  )
    problems.push('Enter explicit positive resident quantity choices in the item precision.');
  if (draft.citizenSelectable === 'yes' && draft.citizenQuantityMode === 'explicit_choices' && new Set(choices).size !== choices.length)
    problems.push('Remove duplicate resident quantity choices.');
  if (!draft.coverage) problems.push('Choose family or person coverage.');
  if (!draft.repeat && !draft.allowancePeriod) problems.push('Choose how often a family can get relief.');
  const whole = (v: string, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max;
  if (draft.allowancePeriod === 'rolling_days' && !whole(draft.allowanceDays, 365))
    problems.push('Enter the days between packs, 1 to 365.');
  if (draft.allowancePeriod === 'rolling_days' && draft.allowanceEvacDays.trim() && !whole(draft.allowanceEvacDays, 365))
    problems.push('Enter the days between packs in an evacuation center, 1 to 365, or leave it empty.');
  if (draft.allowancePeriod && draft.allowanceCap.trim() && !whole(draft.allowanceCap, 100))
    problems.push('Enter the most packs in one operation, 1 to 100, or leave it empty.');
  if (
    draft.allowancePeriod &&
    (draft.largeMin.trim() || draft.largeExtra.trim()) &&
    (!whole(draft.largeMin, 30) || !draft.largeExtra.trim())
  )
    problems.push('For large families, enter both the family size and the extra amount, or leave both empty.');
  if (!draft.lifetime) problems.push('Choose reservation expiry behavior.');
  // Edge matrix J30 (24 Dec 2026): the box asks for hours, so its line does too; the draft holds the seconds sent.
  if (draft.lifetime === 'duration' && (!/^[1-9]\d*$/.test(draft.seconds) || !Number.isSafeInteger(Number(draft.seconds))))
    problems.push(HOLD_HOURS);
  if (!draft.separateApproverIssuer || !draft.separateIssuerReceiver) problems.push('Explicitly choose both staff separation rules.');
  if (!draft.receipt) problems.push('Choose receipt and variance handling.');
  if (!draft.delivery) problems.push('Choose whether a separate delivery event is required.');
  if (draft.supportingReference.length > 2000 || draft.sourceNote.length > 2000)
    problems.push('Supporting reference and source note must each be at most 2000 characters.');
  return problems;
}
/** Completeness preview only. The backend validates and evaluates the published rule independently. */
export function completeRuleMaterial(draft: RuleEditorDraft, context: RuleEditorContext): RuleMaterial | null {
  if (ruleDraftProblems(draft, context).length) return null;
  const source = context.eligibility.find((source) => source.key === draft.eligibility)!,
    item = context.items.find((item) => item.id === draft.item)!;
  return {
    program_key: context.program.key,
    eligibility: {
      kind: 'published_program',
      service_version: source.service_version,
      window_version: source.window_version,
      subject: 'canonical_request_owner',
    },
    cycle_id: draft.cycle,
    items: [
      {
        item_id: item.id,
        unit: structuredClone(item.unit),
        quantity_rule: { kind: draft.quantityKind as 'exact' | 'maximum', amount: draft.quantity },
        citizen_selectable: draft.citizenSelectable === 'yes',
        citizen_quantity_choices:
          draft.citizenSelectable === 'yes' && draft.citizenQuantityMode === 'explicit_choices' ? ruleChoices(draft) : null,
      },
    ],
    coverage: {
      unit: draft.coverage as 'canonical_family' | 'canonical_person',
      shared_family_centre_history_required: true,
      repeat: draft.repeat as 'once_per_cycle' | 'within_published_quantity_cap',
    },
    reservation: {
      validity: draft.lifetime === 'duration' ? { kind: 'duration', seconds: Number(draft.seconds) } : { kind: 'no_auto_expiry' },
      pre_release_cancellation: 'assigned_staff',
      expiry_after_release: 'not_a_stock_return',
    },
    stock_expiry: { supported_lots: 'known_current_or_not_applicable' },
    actors: {
      separate_approver_issuer: draft.separateApproverIssuer === 'yes',
      separate_issuer_receiver: draft.separateIssuerReceiver === 'yes',
    },
    receipt: { mode: draft.receipt as 'full_usable_only' | 'record_variance_for_assigned_resolution' },
    delivery: { distinct_record_required: draft.delivery === 'yes' },
    supporting_reference: draft.supportingReference.trim() || null,
    source_note: draft.sourceNote.trim() || null,
  };
}
