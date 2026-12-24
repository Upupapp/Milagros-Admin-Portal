import { ruleFormForOperation } from './relief-rule-form';
import type { RuleDraftForm } from './relief-operations-types';

describe('matrix G G3.2: a program moved to another relief operation', () => {
  const form = {
    cycle_id: 'round-2',
    item_id: 'family-food-pack',
    quantity_raw: '1',
    supporting_reference_raw: 'Round 2 of the December 2026 family food packs (sample)',
    source_note_raw: 'Sample note',
  } as unknown as RuleDraftForm;

  it('keeps every setting but the reference written for the operation it leaves', () => {
    const moved = ruleFormForOperation(form, 'typhoon-ben');
    expect(moved.cycle_id).toBe('typhoon-ben');
    expect(moved.supporting_reference_raw).toBe('');
    expect(moved.item_id).toBe('family-food-pack');
    expect(moved.quantity_raw).toBe('1');
    expect(moved.source_note_raw).toBe('Sample note');
    expect(form.supporting_reference_raw).toBe('Round 2 of the December 2026 family food packs (sample)');
  });

  it('keeps the reference when the operation stays the same', () => {
    expect(ruleFormForOperation(form, 'round-2')).toEqual(form);
  });
});
