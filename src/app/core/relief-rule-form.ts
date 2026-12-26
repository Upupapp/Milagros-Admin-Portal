import type { RuleEditorDraft } from './relief-rule-editor';
import type { RuleDraftForm } from './relief-operations-types';
const fields: Record<keyof RuleEditorDraft, keyof RuleDraftForm> = {
  eligibility: 'eligibility_key',
  cycle: 'cycle_id',
  item: 'item_id',
  quantityKind: 'quantity_kind',
  quantity: 'quantity_raw',
  citizenSelectable: 'citizen_selectable',
  citizenQuantityMode: 'citizen_quantity_mode',
  citizenQuantities: 'citizen_quantities_raw',
  coverage: 'coverage_unit',
  repeat: 'repeat_rule',
  lifetime: 'reservation_lifetime',
  seconds: 'reservation_seconds_raw',
  expiry: 'stock_expiry',
  separateApproverIssuer: 'separate_approver_issuer',
  separateIssuerReceiver: 'separate_issuer_receiver',
  receipt: 'receipt_mode',
  delivery: 'distinct_delivery_required',
  supportingReference: 'supporting_reference_raw',
  sourceNote: 'source_note_raw',
  allowancePeriod: 'allowance_period',
  allowanceDays: 'allowance_days_raw',
  allowanceEvacDays: 'allowance_evacuation_days_raw',
  allowanceCountFrom: 'allowance_count_from',
  allowanceCap: 'allowance_cap_raw',
  largeMin: 'large_family_min_raw',
  largeExtra: 'large_family_extra_raw',
};
/** Relief plan 4.3: fields a form saved before allowances does not have; they read as empty. */
const OPTIONAL = new Set<keyof RuleDraftForm>([
  'allowance_period',
  'allowance_days_raw',
  'allowance_evacuation_days_raw',
  'allowance_count_from',
  'allowance_cap_raw',
  'large_family_min_raw',
  'large_family_extra_raw',
]);
const enums: Partial<Record<keyof RuleDraftForm, string[]>> = {
  quantity_kind: ['', 'exact', 'maximum'],
  citizen_selectable: ['', 'yes', 'no'],
  citizen_quantity_mode: ['', 'no_quantity', 'explicit_choices'],
  coverage_unit: ['', 'canonical_family', 'canonical_person'],
  repeat_rule: ['', 'once_per_cycle', 'within_published_quantity_cap'],
  reservation_lifetime: ['', 'no_auto_expiry', 'duration'],
  stock_expiry: ['', 'known_current_or_not_applicable'],
  separate_approver_issuer: ['', 'yes', 'no'],
  separate_issuer_receiver: ['', 'yes', 'no'],
  receipt_mode: ['', 'full_usable_only', 'record_variance_for_assigned_resolution'],
  distinct_delivery_required: ['', 'yes', 'no'],
  allowance_period: ['', 'rolling_days', 'calendar_week', 'calendar_month', 'once_per_operation'],
  allowance_count_from: ['', 'received', 'approved'],
};
export function validRuleForm(value: unknown): value is RuleDraftForm {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const form = value as Record<string, unknown>,
    keys = Object.values(fields);
  return (
    Object.keys(form).every((key) => (keys as string[]).includes(key)) &&
    keys.every(
      (key) =>
        (OPTIONAL.has(key) && form[key] === undefined) ||
        (typeof form[key] === 'string' &&
          (form[key] as string).length <= 2000 &&
          (!enums[key] || enums[key]!.includes(form[key] as string))),
    )
  );
}
/** Renames fields only: raw whitespace, unfinished tokens and explicit blanks round-trip. */
export function ruleDraftToForm(draft: RuleEditorDraft): RuleDraftForm {
  const form = Object.fromEntries(Object.entries(fields).map(([ui, wire]) => [wire, draft[ui as keyof RuleEditorDraft]])) as RuleDraftForm;
  // Relief plan 5.11: the only supported batch rule is a line of text, not a one-option select.
  return { ...form, stock_expiry: 'known_current_or_not_applicable' };
}
export function ruleFormToDraft(form: RuleDraftForm): RuleEditorDraft {
  return Object.fromEntries(Object.entries(fields).map(([ui, wire]) => [ui, form[wire] ?? ''])) as unknown as RuleEditorDraft;
}
/**
 * Matrix G G3.2 (24 Dec 2026): a program's allowance moved to another relief operation (Start the operation) keeps every
 * setting but its reference, which was written for the operation it leaves ("Round 2 of the December 2026 family food
 * packs" stayed on Typhoon Ben's rule). The same operation keeps everything.
 */
export function ruleFormForOperation(form: RuleDraftForm, cycleId: string): RuleDraftForm {
  return form.cycle_id === cycleId ? { ...form } : { ...form, cycle_id: cycleId, supporting_reference_raw: '' };
}
