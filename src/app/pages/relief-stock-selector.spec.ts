import { TestBed } from '@angular/core/testing';
import { ReliefStockSelector } from './relief-stock-selector';
import { stockChoiceReservable } from '../core/relief-stock-selection';
import type { PhysicalStockSelectionView } from '../core/relief-stock-selection';
const id = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0'),
  unit = { unit_code: 'kg', precision: 3, item_version: 1 };
function context(): PhysicalStockSelectionView {
  return {
    actor: { user_id: id(1), person_id: 'reviewer' },
    intake_id: id(2),
    intake_version: 5,
    operation_version: 3,
    claim: { id: id(3), version: 1, item_id: id(4), quantity: '1.000', unit: { ...unit } },
    options: [
      {
        lot_id: id(5),
        lot_version: 2,
        lot_label: 'SYNTHETIC lot',
        warehouse: { id: id(6), label: 'SYNTHETIC warehouse' },
        item: {
          id: id(4),
          version: 1,
          label: 'SYNTHETIC rice',
          office: { id: id(7), label: 'SYNTHETIC office' },
          unit: { ...unit },
          active: true,
        },
        unit: { ...unit },
        expiry_kind: 'not_applicable',
        expires_on: null,
        opening: 'declared',
        recorded_available: '2.000',
        physical_operation: { allowed: true, reasons: [] },
      },
    ],
    has_next_page: false,
    checked_at: '2026-10-18T10:00:00Z',
    source_label: 'SYNTHETIC stock ledger',
    reserve: { allowed: true, reasons: [] },
    reference_required: false,
  };
}
async function setup(c = context()) {
  TestBed.configureTestingModule({ imports: [ReliefStockSelector] });
  const fixture = TestBed.createComponent(ReliefStockSelector);
  fixture.componentRef.setInput('context', c);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, page: fixture.componentInstance };
}
describe('explicit physical stock selection presentation', () => {
  /** Two warehouses: the first has a batch that expires later and one that doesn't expire, the second the one that expires first. */
  const stores = () => {
    const c = context(),
      base = c.options[0],
      dated = (n: number, warehouse: number, expires_on: string, free = '2.000') => ({
        ...base,
        lot_id: id(n),
        lot_label: 'SYNTHETIC lot ' + n,
        warehouse: { id: id(warehouse), label: 'SYNTHETIC warehouse ' + warehouse },
        expiry_kind: 'known' as const,
        expires_on,
        recorded_available: free,
      });
    c.options = [base, dated(20, 6, '2099-03-01'), dated(21, 30, '2099-01-15'), dated(22, 30, '2098-01-01', '0.500')];
    return c;
  };

  it('starts from the warehouse the operation plan names for the barangay, and only when it is listed (Typhoon Ada run)', async () => {
    const planned = await setup({ ...stores(), site_warehouse_id: id(6) });
    expect(planned.page.warehouse()).toBe(id(6));
    // Its batch that expires first; the one that doesn't expire comes last.
    expect(planned.page.lot()).toBe(id(20));
    TestBed.resetTestingModule();
    const other = await setup({ ...stores(), site_warehouse_id: id(99) });
    expect([other.page.warehouse(), other.page.lot()]).toEqual([id(30), id(21)]);
    TestBed.resetTestingModule();
    // The planned warehouse has nothing left that covers the amount: the first batch to use anywhere is chosen.
    const c = stores();
    c.options = c.options.map((r) => (r.warehouse.id === id(6) ? { ...r, recorded_available: '0.000' } : r));
    const empty = await setup({ ...c, site_warehouse_id: id(6) });
    expect([empty.page.warehouse(), empty.page.lot()]).toEqual([id(30), id(21)]);
  });

  it('28 Dec 2026: starts from the warehouse used last, with the last proof as the note, and never on an expired or empty batch', async () => {
    TestBed.configureTestingModule({ imports: [ReliefStockSelector] });
    const fixture = TestBed.createComponent(ReliefStockSelector),
      page = fixture.componentInstance;
    fixture.componentRef.setInput('context', { ...stores(), site_warehouse_id: id(30) });
    fixture.componentRef.setInput('startWarehouse', id(6));
    fixture.componentRef.setInput('note', 'SYNTHETIC logbook page 12');
    fixture.detectChanges();
    await fixture.whenStable();
    expect([page.warehouse(), page.lot(), page.reference()]).toEqual([id(6), id(20), 'SYNTHETIC logbook page 12']);
    expect(page.dirty()).toBe(false);
    page.reviewed.set(true);
    expect(page.valid()).toBe(true);
    // Another warehouse brings its own first batch, not the one that expired earlier with too little left.
    page.chooseWarehouse(id(30));
    expect([page.warehouse(), page.lot(), page.reviewed()]).toEqual([id(30), id(21), false]);
    // Only an expired and an empty batch: nothing is chosen for them.
    TestBed.resetTestingModule();
    const c = stores();
    c.options = [
      { ...c.options[1], expires_on: '2020-01-01' },
      { ...c.options[1], lot_id: id(23), recorded_available: '0.000' },
    ];
    const none = await setup(c);
    expect([none.page.warehouse(), none.page.lot()]).toEqual(['', '']);
  });

  it('emits the exact reviewed claim/lot intent without mutating balances', async () => {
    const { page } = await setup(),
      emit = vi.spyOn(page.action, 'emit');
    // The only batch is chosen, but nothing is sent until the person ticks that they checked it.
    expect(page.lot()).toBe(id(5));
    page.reserve();
    expect(emit).not.toHaveBeenCalled();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.reviewed.set(true);
    page.reserve();
    expect(emit).toHaveBeenCalledExactlyOnceWith({
      kind: 'reserve',
      fields: {
        expected_intake_version: 5,
        expected_operation_version: 3,
        claim_id: id(3),
        expected_claim_version: 1,
        warehouse_id: id(6),
        lot_id: id(5),
        expected_lot_version: 2,
        item_id: id(4),
        unit,
        quantity: '1.000',
        reference: null,
      },
    });
    expect(page.context().options[0].recorded_available).toBe('2.000');
  });
  it('never converts unknown, undeclared, insufficient or mismatched stock into a reservable lot', () => {
    const c = context();
    for (const patch of [
      { recorded_available: null },
      { opening: 'unknown' as const },
      { expiry_kind: 'unknown' as const },
      { recorded_available: '0.999' },
      { recorded_available: '2.0001' },
      { expiry_kind: 'known' as const, expires_on: null },
      { expiry_kind: 'known' as const, expires_on: '2026-02-31' },
      { item: { ...c.options[0].item, active: false } },
      { unit: { ...unit, item_version: 2 } },
      { physical_operation: { allowed: false, reasons: [] } },
    ])
      expect(stockChoiceReservable({ ...c.options[0], ...patch }, c.claim, c.checked_at)).toBe(false);
    expect(stockChoiceReservable({ ...c.options[0], recorded_available: '1' }, c.claim, c.checked_at)).toBe(true);
  });
  it('never offers a batch the morning after its last day, on a server that still goes by the day in UTC (25 Dec 2026)', async () => {
    const c = context(),
      row = { ...c.options[0], expiry_kind: 'known' as const, expires_on: '2026-12-25' };
    // One minute to midnight in Milagros, then 6:30 the next morning, when it is still 25 December in UTC.
    expect(stockChoiceReservable(row, c.claim, '2026-12-25T15:59:00.000Z')).toBe(true);
    expect(stockChoiceReservable(row, c.claim, '2026-12-25T22:30:00.000Z')).toBe(false);
    const { fixture, page } = await setup();
    fixture.componentRef.setInput('context', { ...c, options: [row], checked_at: '2026-12-25T22:30:00.000Z' });
    fixture.detectChanges();
    await fixture.whenStable();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.reviewed.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.valid()).toBe(false);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('expiry: 25 Dec 2026');
    expect(text).toContain('This batch has expired. Choose another batch.');
    expect(text).not.toContain('does not have enough stock');
  });
  it('preserves unsent selection/reference on changed stock but requires explicit adoption', async () => {
    const { fixture, page } = await setup();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.updateReference('SYNTHETIC unsent observation');
    page.reviewed.set(true);
    const next = context();
    next.options[0].lot_version++;
    next.options[0].recorded_available = '1.500';
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(true);
    expect(page.reference()).toBe('SYNTHETIC unsent observation');
    expect(page.lot()).toBe(id(5));
    expect(page.reviewed()).toBe(false);
    expect(page.valid()).toBe(false);
    page.adopt();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(false);
    expect(page.reference()).toBe('SYNTHETIC unsent observation');
    expect(page.warehouse()).toBe(id(6));
    expect(page.lot()).toBe(id(5));
    expect(page.reviewed()).toBe(false);
    expect(page.dropped()).toBe('');
    expect(page.valid()).toBe(false);
    page.reviewed.set(true);
    expect(page.valid()).toBe(true);
  });
  it('QA follow-up: says when the chosen batch is no longer offered, keeping the warehouse and reference', async () => {
    const { fixture, page } = await setup();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.updateReference('SYNTHETIC unsent observation');
    const next = context();
    next.options[0].lot_id = id(9);
    next.options[0].lot_label = 'SYNTHETIC other lot';
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain(
      'keeps your note, and keeps the warehouse and batch (SYNTHETIC warehouse / SYNTHETIC lot) while they are still offered',
    );
    page.adopt();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.reference()).toBe('SYNTHETIC unsent observation');
    expect(page.warehouse()).toBe(id(6));
    expect(page.lot()).toBe(id(9));
    expect(page.reviewed()).toBe(false);
    expect(page.dropped()).toBe(
      'SYNTHETIC warehouse / SYNTHETIC lot is no longer offered. The batch to use first is chosen instead: check it.',
    );
    expect(fixture.nativeElement.textContent).toContain('The batch to use first is chosen instead: check it.');
    page.chooseLot(id(9));
    expect(page.dropped()).toBe('');
  });
  it('says why the server refuses a batch instead of blaming its count', async () => {
    const { fixture, page } = await setup(),
      c = context();
    c.options[0].physical_operation = {
      allowed: false,
      reasons: [{ code: 'PHYSICAL_STOCK_UNAVAILABLE', detail: 'WAREHOUSE_REFERENCE_CHANGED' }],
    };
    fixture.componentRef.setInput('context', c);
    fixture.detectChanges();
    await fixture.whenStable();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    fixture.detectChanges();
    await fixture.whenStable();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain("This warehouse's record is out of date or closed.");
    expect(text).not.toContain('starting count, available stock or expiry is not recorded');
    expect(page.valid()).toBe(false);
  });
  describe('what the grey "Hold the approved amount" waits for (practice run, 26 Dec 2026)', () => {
    const reader = (fixture: Awaited<ReturnType<typeof setup>>['fixture']) => async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement,
        button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Hold the approved amount')!;
      return { grey: button.disabled, says: button.parentElement!.querySelector('button + p[role="status"]')?.textContent ?? '' };
    };
    it('names it beside the button, in the order of the form, and goes away once the amount can be held', async () => {
      const { fixture, page } = await setup({ ...context(), reference_required: true }),
        now = reader(fixture);
      // The batch to use first is chosen already (28 Dec 2026); the two boxes can still be emptied.
      page.chooseWarehouse('');
      expect(await now()).toEqual({ grey: true, says: 'Not ready to save: Choose a warehouse.' });
      page.chooseWarehouse(id(6));
      page.chooseLot('');
      expect(await now()).toEqual({ grey: true, says: 'Not ready to save: Choose a batch.' });
      page.chooseLot(id(5));
      page.reviewed.set(true);
      // Everything is filled in except the note: this is where the button stayed grey without a word.
      expect(await now()).toEqual({
        grey: true,
        says: 'Not ready to save: Write the note, such as the hand-out list or logbook page.',
      });
      page.updateReference('SYNTHETIC hand-out list, page 2');
      expect(await now()).toEqual({
        grey: true,
        says: 'Not ready to save: Tick the box to say you checked the quantity, the warehouse and the batch.',
      });
      page.reviewed.set(true);
      expect(await now()).toEqual({ grey: false, says: '' });
    });
    it('says nothing twice where the batch itself says why it can’t be used', async () => {
      const c = context();
      c.options[0].recorded_available = '0.500';
      const { fixture, page } = await setup(c),
        now = reader(fixture);
      page.chooseWarehouse(id(6));
      page.chooseLot(id(5));
      expect(await now()).toEqual({ grey: true, says: '' });
      expect(fixture.nativeElement.textContent).toContain('This batch does not have enough stock for the approved quantity.');
    });
    it('says so when no warehouse has a batch of the item, instead of asking for a warehouse that is not in the list', async () => {
      const { fixture } = await setup({ ...context(), options: [] });
      expect(await reader(fixture)()).toEqual({
        grey: true,
        says: 'Not ready to save: No warehouse you can use has a batch of this item. Check Inventory.',
      });
    });
  });
  it('can load additional scoped choices without replacing the unchanged selected lot', async () => {
    const { fixture, page } = await setup();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.updateReference('SYNTHETIC preserved');
    page.reviewed.set(true);
    const next = context();
    next.options.push({ ...next.options[0], lot_id: id(8), lot_label: 'SYNTHETIC second lot' });
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.changed()).toBe(false);
    expect(page.lot()).toBe(id(5));
    expect(page.reference()).toBe('SYNTHETIC preserved');
  });
  it('clears prior private form fields when the actual actor or request changes', async () => {
    const { fixture, page } = await setup();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.updateReference('SYNTHETIC previous actor detail');
    const next = context();
    next.actor = { user_id: id(9), person_id: 'other' };
    fixture.componentRef.setInput('context', next);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.reference()).toBe('');
    expect(page.dirty()).toBe(false);
    expect(page.reviewed()).toBe(false);
  });
  it('blocks another reservation while a prior outcome is uncertain and preserves the unsent reference', async () => {
    const { fixture, page } = await setup();
    page.chooseWarehouse(id(6));
    page.chooseLot(id(5));
    page.updateReference('SYNTHETIC pending reference');
    fixture.componentRef.setInput('uncertain', id(99));
    fixture.detectChanges();
    await fixture.whenStable();
    const emit = vi.spyOn(page.action, 'emit');
    page.reviewed.set(true);
    page.reserve();
    expect(emit).not.toHaveBeenCalled();
    expect(page.reference()).toBe('SYNTHETIC pending reference');
  });
});
