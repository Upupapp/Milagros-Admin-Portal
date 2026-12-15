import { TestBed } from '@angular/core/testing';
import { LedgerEntry } from '../../core/relief-stock-api';
import { StockHistory } from './stock-history';

function entry(over: Partial<LedgerEntry>): LedgerEntry {
  return {
    command_uuid: 'command',
    kind: 'stock_opening',
    movement_id: 'opening',
    lot_id: 'lot',
    warehouse_id: 'warehouse',
    item_id: 'item',
    actor_user_id: 'user',
    acting_person_id: 'staff',
    quantity: '5.000',
    unit: { unit_code: 'kg', precision: 3, item_version: 1 },
    lot_before_version: 1,
    lot_after_version: 2,
    before: { on_hand: null, reserved: null, quarantined: null },
    after: { on_hand: '5.000', reserved: '0.000', quarantined: '0.000' },
    occurred_at: '2026-12-14T01:00:00Z',
    recorded_at: '2026-12-14T01:00:04Z',
    source: 'Warehouse count',
    reason: '',
    provider: null,
    ...over,
  };
}

describe('StockHistory', () => {
  function render(entries: LedgerEntry[]) {
    const fixture = TestBed.createComponent(StockHistory);
    fixture.componentRef.setInput('entries', entries);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('reads each entry in plain words: what happened, the counts after it and what they were before', () => {
    const el = render([
      entry({}),
      entry({
        kind: 'stock_reserve',
        movement_id: 'reserve',
        quantity: '2.000',
        before: { on_hand: '5.000', reserved: '0.000', quarantined: '0.000' },
        after: { on_hand: '5.000', reserved: '2.000', quarantined: '0.000' },
        source: 'Relief request',
        provider: 'MSWDO',
        reason: 'Family relief',
      }),
    ]);
    expect([...el.querySelectorAll('thead th')].map((th) => th.textContent!.trim())).toEqual([
      'When it happened',
      'What happened',
      'On hand',
      'Reserved',
      'Set aside',
      'Proof',
    ]);
    const [first, second] = [...el.querySelectorAll('tbody tr')].map((tr) => tr.textContent!.replace(/\s+/g, ' '));
    expect(first).toContain('Starting count');
    expect(first).toContain('was not counted yet');
    expect(first).not.toContain('Unknown');
    expect(second).toContain('Reserved for a request');
    expect(second).toContain('2.000 kg');
    expect(second).toContain('was 0.000');
    expect(second).toContain('From MSWDO');
    expect(second).toContain('Family relief');
  });
});
