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
        reason: 'Explicit approved assistance hold',
      }),
    ]);
    expect([...el.querySelectorAll('thead th')].map((th) => th.textContent!.trim())).toEqual([
      'When it happened',
      'What happened',
      'On hand',
      'Held',
      'Proof',
    ]);
    // Ella, 22 Dec 2026: stock kept back is not on the website.
    expect(el.textContent).not.toMatch(/set aside|set-aside|quarantin/i);
    const [first, second] = [...el.querySelectorAll('tbody tr')].map((tr) => tr.textContent!.replace(/\s+/g, ' '));
    expect(first).toContain('Starting count');
    expect(first).not.toContain('Unknown');
    // Review run 3 (19 Dec 2026): said once, with the row's "What happened", never under each count.
    const row = el.querySelectorAll('tbody tr')[0]!,
      cells = [...row.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim());
    expect(row.querySelector('th')!.textContent!.replace(/\s+/g, ' ')).toContain('Before this: not counted yet');
    expect(cells.slice(1, 3)).toEqual(['5', '0']);
    expect(second).toContain('Held for a family');
    expect(second).toContain('2 kg');
    expect(second).toContain('was 0');
    expect(second).toContain('From MSWDO');
    expect(second).toContain('Held for an approved request');
    expect(second).not.toContain('Explicit');
  });

  it("shows the hand-out steps' proof in staff words, by the movement's kind (19 Dec 2026)", () => {
    const el = render([
      entry({
        kind: 'stock_release',
        movement_id: 'release',
        source: 'Hand-out logbook p. 3',
        reason: 'Actual physical full-quantity release',
      }),
      entry({
        kind: 'stock_unreserve',
        movement_id: 'expired',
        source: 'Hand-out logbook p. 4',
        reason: 'Published hold duration expired',
      }),
      entry({ kind: 'stock_unreserve', movement_id: 'cancelled', source: 'Family moved away', reason: 'Family moved away' }),
      entry({ kind: 'stock_receive', movement_id: 'receive', source: 'Delivery receipt DR-1', reason: 'Second truck' }),
    ]);
    const rows = [...el.querySelectorAll('tbody tr td:last-child')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows).toEqual([
      'Hand-out logbook p. 3 Handed out in full',
      'Hand-out logbook p. 4 The hold ran out',
      'Family moved away',
      'Delivery receipt DR-1 Second truck',
    ]);
  });

  it('writes a count noun in its plural: "100 packs", "1 pack" (review run 3, 19 Dec 2026)', () => {
    const pack = { unit_code: 'pack', precision: 0, item_version: 1 };
    const el = render([
      entry({ kind: 'stock_receive', movement_id: 'receive', quantity: '100.000', unit: pack }),
      entry({ kind: 'stock_release', movement_id: 'release', quantity: '1.000', unit: pack }),
    ]);
    expect([...el.querySelectorAll('tbody th small:first-of-type')].map((s) => s.textContent!.trim())).toEqual(['100 packs', '1 pack']);
  });
});
