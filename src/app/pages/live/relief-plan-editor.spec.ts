import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../../testing/until';
import { PlanStock, type PlanRow } from '../../core/relief-plan';
import type { ReliefApi } from '../../core/relief-api';
import type { ReliefStockApi, StockLot } from '../../core/relief-stock-api';
import { ReliefPlanEditor } from './relief-plan-editor';

const office = '00000000-0000-4000-8000-0000000000a1',
  other = '00000000-0000-4000-8000-0000000000a2',
  W_A = '00000000-0000-4000-8000-00000000000a',
  W_B = '00000000-0000-4000-8000-00000000000b',
  W_GONE = '00000000-0000-4000-8000-00000000000c',
  W_OTHER = '00000000-0000-4000-8000-00000000000d',
  FOOD = '00000000-0000-4000-8000-0000000000f1',
  KIT = '00000000-0000-4000-8000-0000000000f2',
  TAWAD = '00000000-0000-4000-8000-0000000000b1';
const warehouse = (id: string, name: string, over: object = {}) => ({
  id,
  version: 1,
  office_id: office,
  name,
  barangay_id: TAWAD,
  ...over,
});
const item = (id: string, name: string, unit_code: string) => ({
  id,
  version: 1,
  office_id: office,
  name,
  unit_code,
  precision: 0,
  active: true,
});
const lot = (w: string, it: ReturnType<typeof item>, available: string) =>
  ({
    lot_id: crypto.randomUUID(),
    lot_version: 1,
    warehouse: { id: w },
    item: it,
    lot_code: 'SAMPLE-1',
    unit: { unit_code: it.unit_code, precision: 0, item_version: 1 },
    expiry_kind: 'known',
    expires_on: '2099-01-01',
    opening: { state: 'declared', declaration: {} },
    balance: { on_hand: available, reserved: '0', quarantined: '0', available, low_stock: false },
    receive: { allowed: true, reasons: [] },
    server_time: new Date().toISOString(),
  }) as unknown as StockLot;

/** Sample warehouse A gives 200 food packs and 30 hygiene kits; B is in use and empty; one removed, one another office's. */
async function setup(rows: PlanRow[] = [], disabled = false) {
  const food = item(FOOD, 'Family food pack', 'pack'),
    kit = item(KIT, 'Hygiene kit', 'kit');
  const stockApi = {
    context: vi.fn().mockResolvedValue({
      contract: 'S07-STOCK-1',
      capabilities: { view_inventory: true },
      warehouses: [
        warehouse(W_A, 'Sample warehouse A'),
        warehouse(W_B, 'Sample warehouse B'),
        warehouse(W_GONE, 'Sample removed warehouse', { active: false }),
        warehouse(W_OTHER, 'Sample other office warehouse', { office_id: other }),
      ],
      items: [food, kit],
    }),
    inventory: vi.fn(async (w: string) => ({
      items: w === W_A ? [lot(W_A, food, '200'), lot(W_A, kit, '30')] : w === W_GONE ? [lot(W_GONE, food, '99')] : [],
      next_cursor: null,
    })),
  };
  const reliefApi = { barangays: vi.fn().mockResolvedValue([{ id: TAWAD, name: 'Tawad' }]) };
  const plan = new PlanStock(stockApi as unknown as ReliefStockApi, reliefApi as unknown as ReliefApi);
  await plan.load(office);
  TestBed.configureTestingModule({ imports: [ReliefPlanEditor] });
  const fixture = TestBed.createComponent(ReliefPlanEditor);
  fixture.componentRef.setInput('stock', plan);
  fixture.componentRef.setInput('office', office);
  fixture.componentRef.setInput('rows', rows);
  fixture.componentRef.setInput('disabled', disabled);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement,
    editor = fixture.componentInstance;
  const box = () => {
    fixture.detectChanges();
    return [...el.querySelectorAll('.ftable tbody tr')].map((tr) =>
      [...tr.querySelectorAll('th, td')].map((c) => (c.textContent ?? '').trim()).filter(Boolean),
    );
  };
  return { editor, el, box, stockApi, fixture };
}
const row = (over: Partial<PlanRow> = {}): PlanRow => ({
  id: crypto.randomUUID(),
  barangay_id: TAWAD,
  warehouse_id: W_A,
  item_id: FOOD,
  planned_quantity: '',
  from: '',
  to: '',
  ...over,
});

describe('Free to give now, at the top of the distribution plan (Ella, 22 Dec 2026)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists the warehouses in use of the office only, each item free now, and says when one has nothing free', async () => {
    const { el, box, stockApi } = await setup();
    expect(el.querySelector('.free h3')?.textContent).toBe('Free to give now');
    expect(box()).toEqual([
      ['Sample warehouse A', 'Family food pack', '200 packs', '0 packs', 'Use'],
      ['Hygiene kit', '30 kits', '0 kits', 'Use'],
      ['Sample warehouse B', 'Nothing free to give now'],
    ]);
    const text = el.textContent ?? '';
    expect(text).not.toContain('Sample removed warehouse');
    expect(text).not.toContain('Sample other office warehouse');
    // A removed warehouse's stock is never read for the plan.
    expect(stockApi.inventory.mock.calls.map((c) => c[0])).toEqual([W_A, W_B]);
  });

  it('shows how much the plan already takes from each, following the rows as they change', async () => {
    const { editor, box } = await setup([row({ planned_quantity: '150' })]);
    expect(box()[0]).toEqual(['Sample warehouse A', 'Family food pack', '200 packs', '150 packs', 'Use']);
    editor.rows.update((list) => [...list, row({ planned_quantity: '40' })]);
    expect(box()[0]).toEqual(['Sample warehouse A', 'Family food pack', '200 packs', '190 packs', 'Use']);
    editor.set(0, 'planned_quantity', '200');
    expect(box()[0]).toEqual(['Sample warehouse A', 'Family food pack', '200 packs', '240 packs', 'Use']);
    expect(editor.freeNow()[0]!.lines[0]!.over).toBe(true);
    // A row taking from the empty warehouse shows there, over what it can give.
    editor.set(1, 'warehouse_id', W_B);
    const lines = box();
    expect(lines[0]).toEqual(['Sample warehouse A', 'Family food pack', '200 packs', '200 packs', 'Use']);
    expect(lines.at(-1)).toEqual(['Sample warehouse B', 'Family food pack', '0 packs', '40 packs', 'Use']);
  });

  it('Use fills the first row without a warehouse, or adds a row, and does nothing while the editor is disabled', async () => {
    const { editor, el, fixture } = await setup([row({ planned_quantity: '10' }), row({ warehouse_id: '', item_id: '' })]);
    const useKit = () =>
      [...el.querySelectorAll<HTMLButtonElement>('.ftable button')].find(
        (b) => b.getAttribute('aria-label') === 'Use Sample warehouse A, Hygiene kit in a row',
      )!;
    useKit().click();
    fixture.detectChanges();
    expect(editor.rows()).toHaveLength(2);
    expect(editor.rows()[1]).toMatchObject({ barangay_id: TAWAD, warehouse_id: W_A, item_id: KIT });
    useKit().click();
    fixture.detectChanges();
    expect(editor.rows()).toHaveLength(3);
    expect(editor.rows()[2]).toMatchObject({ barangay_id: '', warehouse_id: W_A, item_id: KIT, planned_quantity: '' });

    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(useKit().disabled).toBe(true);
    editor.use(W_A, KIT);
    expect(editor.rows()).toHaveLength(3);
  });

  it('25 Dec 2026: a row from a warehouse not assigned to this person stays as it is, and Use and Add leave it alone', async () => {
    const theirs = row({ warehouse_id: '00000000-0000-4000-8000-0000000000f8', planned_quantity: '900' }),
      { editor, el, fixture } = await setup([theirs]);
    const box = (label: string) => el.querySelector<HTMLSelectElement>(`[aria-label="${label}, row 1"]`)!;
    for (const label of ['Barangay', 'Warehouse', 'Item', 'Quantity', 'Hand out from', 'Hand out to'])
      expect(box(label).disabled, label).toBe(true);
    await until(
      () => box('Warehouse').selectedOptions[0]?.text === 'A warehouse not assigned to you',
      () => fixture.detectChanges(),
    );
    expect(el.querySelector('[aria-label="Remove row 1"]')).toBeNull();
    expect(el.textContent).toContain('This row stays as it is. The Super Admin can change it.');
    expect(el.querySelector('.prow .num')!.textContent).toBe('–');
    editor.use(W_A, KIT);
    expect(editor.rows()).toHaveLength(2);
    expect(editor.rows()[0]).toEqual(theirs);
    editor.rows.set([theirs]);
    editor.add();
    expect(editor.rows()[1]).toMatchObject({ warehouse_id: '', item_id: '' });
  });

  it('25 Dec 2026: Use leaves a row that already gave out packs, whose warehouse was removed since', async () => {
    const served = row({ warehouse_id: W_GONE }),
      { editor, fixture } = await setup([served]);
    const said = () => (fixture.nativeElement as HTMLElement).querySelector('.rhint')!.textContent!;
    expect(said()).not.toContain('keeps its row');
    fixture.componentRef.setInput('soFar', { out: new Map([[served.id, 20n]]), held: new Map(), holds: new Map() });
    fixture.detectChanges();
    expect(said()).toContain('A barangay that already got some keeps its row.');
    editor.use(W_A, KIT);
    expect(editor.rows()).toHaveLength(2);
    expect(editor.rows()[0]).toEqual(served);
  });

  it('26 Dec 2026: fewer planned than already given or on hold is said beside the row, with the least to enter', async () => {
    const served = row({ planned_quantity: '25' }),
      { editor, el, fixture } = await setup([served]);
    fixture.componentRef.setInput('soFar', {
      out: new Map([[served.id, 20n]]),
      held: new Map(),
      holds: new Map([[served.id, 4n]]),
    });
    fixture.detectChanges();
    expect(editor.tooFew(served)).toBe('');
    editor.set(0, 'planned_quantity', '23');
    fixture.detectChanges();
    expect(el.querySelector('.pdates .few')!.textContent).toBe(
      'The quantity is lower than that. To keep the plan right, enter at least 24.',
    );
    editor.set(0, 'planned_quantity', '');
    fixture.detectChanges();
    expect(el.querySelector('.pdates .few')).toBeNull();
  });

  it('Use also fills a row that still names a removed warehouse', async () => {
    const { editor } = await setup([row({ warehouse_id: W_GONE })]);
    editor.use(W_A, FOOD);
    expect(editor.rows()).toHaveLength(1);
    expect(editor.rows()[0]!.warehouse_id).toBe(W_A);
  });
});
