import { ExecutiveComparison, ExecutiveKind, ExecutiveMetric, ExecutiveReport } from './executive-api';
import {
  NONE_NAMED_SAY,
  NO_NEEDS_SAY,
  cameWords,
  cellsOf,
  comparedFigures,
  countCells,
  reportView,
  stockAmount,
  stockUnit,
} from './report-view';

/** Synthetic reports: the figures of one saved report as the cards of Reports & executive (owner, 18 Dec 2026). */
const metric = (domain: string, name: string, value: string | null, more: Partial<ExecutiveMetric> = {}): ExecutiveMetric =>
  ({
    domain,
    metric: name,
    label: name,
    unit: 'count',
    value,
    validation: 'Validated',
    known: 1,
    unknown: 0,
    coverage: [],
    qualification: '',
    ...more,
  }) as unknown as ExecutiveMetric;
const report = (kind: ExecutiveKind, metrics: ExecutiveMetric[], barangays = ['a', 'b', 'c']) =>
  ({ manifest: { kind, metrics, params: { barangay_ids: barangays } } }) as unknown as ExecutiveReport;
const compared = (metrics: ExecutiveMetric[], deltas: (string | null)[], compatible = true): ExecutiveComparison => ({
  compatible,
  reason: '',
  rows: metrics.map((m, i) => ({
    metric: m.metric,
    unit: m.unit,
    validation: m.validation,
    current: m.value,
    previous: m.value,
    delta: deltas[i],
  })),
});
const peso = { unit: 'PHP' };

describe('A saved report as cards', () => {
  const damage = [
    metric('damage', 'families', '66', { coverage: ['a', 'b'] }),
    metric('damage', 'families', '25', { validation: 'Preliminary', coverage: ['b', 'c'] }),
    metric('damage', 'people', '96'),
    metric('damage', 'houses_total', '5'),
    metric('damage', 'houses_partial', '17'),
    metric('damage', 'housing', '150000.00', peso),
    metric('damage', 'agriculture', null, peso),
  ];
  it('counts the validated figures and says the rest apart', () => {
    const v = reportView(report('damage', damage), (id) => 'Barangay ' + id);
    expect(v.damage).toMatchObject({ houses: '22', totally: '5', partly: '17', cost: '₱150,000', reported: 3 });
    expect(v.damage!.costs.map((c) => c.value)).toEqual(['₱150,000', 'None', 'None', 'None']);
    // Two validated, one waiting; a barangay in both counts as validated.
    expect(v.damage!.cells).toEqual([
      { name: 'Barangay a', state: 'on' },
      { name: 'Barangay b', state: 'on' },
      { name: 'Barangay c', state: 'half' },
    ]);
    expect(v.numbers.map((n) => [n.value, n.label])).toEqual([
      ['66', 'families'],
      ['96', 'people'],
    ]);
    expect(v.waiting).toBe('25 families not validated yet');
    expect(v.tile).toMatchObject({ value: '22', words: 'houses damaged' });
  });
  it('matrix S S7-DATA-2 (25 Dec 2026): Damage & needs lists the needs it holds, validated first, and only that kind has them', () => {
    const needs = [
      metric('damage', 'need:food', '40', { label: 'Food packs', unit: 'packs', validation: 'Preliminary', coverage: ['c'] }),
      // The server's shape (25 Dec 2026): "need:<words>", labelled "Need: <words>"; a report without an amount counted apart.
      metric('damage', 'need:drinking water', '1200', {
        label: 'Need: drinking water',
        unit: 'litres',
        coverage: ['a', 'b'],
        unknown: 1,
      } as Partial<ExecutiveMetric>),
      metric('damage', 'need:tarpaulin', '1', { label: 'Tarpaulin', unit: 'households', coverage: ['b'] }),
      metric('damage', 'need:medicine', null, { label: 'Medicine', unit: 'units', coverage: ['a'] }),
    ];
    const v = reportView(report('damage', [...damage, ...needs]));
    expect(v.needs!.say).toBe('');
    expect(v.needs!.items).toEqual([
      { label: 'Drinking water', value: '1,200 liters', where: '2 barangays · 1 without an amount' },
      { label: 'Medicine', value: 'Not recorded', where: '1 barangay' },
      { label: 'Tarpaulin', value: '1 household', where: '1 barangay' },
      { label: 'Food packs', value: '40 packs', where: '1 barangay · not validated yet' },
    ]);
    // The need rows are not damage figures: the cards and the barangays that reported stay as they were.
    expect(v.damage).toMatchObject({ houses: '22', reported: 3 });
    // A report made before the server added needs says so and where they are; a newer one says none was written.
    const older = report('damage', damage);
    (older.manifest as { dependencies: unknown[] }).dependencies = [
      {
        domain: 'damage',
        reason:
          'Flow counts, historical canonical population deduplication, needs-unit totals and combined economic loss are unavailable; no invented aggregate',
      },
    ];
    expect(reportView(older).needs).toEqual({ items: [], say: NO_NEEDS_SAY });
    expect(NO_NEEDS_SAY).toContain('Each damage report in Damage & needs lists what its barangay needs.');
    expect(reportView(report('damage', damage)).needs).toEqual({ items: [], say: NONE_NAMED_SAY });
    expect(reportView(report('executive', [...damage, ...needs])).needs).toBeNull();
  });
  it('keeps the cards at 0 when no barangay has reported, and shows a dash when the maker had no access', () => {
    const none = reportView(report('executive', []));
    expect(none.damage).toMatchObject({ houses: '–', reported: 0 });
    const zero = reportView(report('damage', [metric('damage', 'families', null, { validation: 'Unknown' } as Partial<ExecutiveMetric>)]));
    expect(zero.damage).toMatchObject({ houses: '0', totally: '0', cost: '₱0' });
    expect(zero.tile).toMatchObject({ value: '0', bar: [] });
    const closed = reportView(
      report('damage', [metric('damage', 'families', null, { qualification: 'Current source access unavailable' })]),
    );
    expect(closed.empty).toBe(true);
    expect(closed.damage).toMatchObject({ houses: '–', cost: '–' });
  });
  it('shows a change only where the server gave one, and a total’s change only when every part has one', () => {
    const v = reportView(report('damage', damage), undefined, compared(damage, ['4', null, '-1', '2', '0', null, null]));
    expect(v.numbers.map((n) => n.up)).toEqual(['+4', '−1']);
    expect(v.damage).toMatchObject({ housesUp: '+2', costUp: '' });
    const partly = reportView(report('damage', damage), undefined, compared(damage, ['4', null, '-1', '2', null, '-5000', '0']));
    expect(partly.damage).toMatchObject({ housesUp: '', costUp: '−₱5,000' });
    const apart = reportView(report('damage', damage), undefined, compared(damage, ['4', null, '-1', '2', '0', '1', '1'], false));
    expect(apart.numbers.every((n) => n.up === '')).toBe(true);
  });
  it('shows the after-action card by its open improvements', () => {
    expect(reportView(report('afteraction', damage), undefined, null, { open: 1, done: 2 }).tile).toEqual({
      value: '1',
      words: 'improvement open',
      bar: [
        { grow: 2, tone: '' },
        { grow: 1, tone: 'n' },
      ],
    });
    expect(reportView(report('afteraction', damage)).tile.value).toBe('–');
  });
  it('puts an incident report in its five steps', () => {
    const v = reportView(
      report('situation', [
        metric('situation', 'active_incidents', '3'),
        metric('situation', 'phase_received', '2'),
        metric('situation', 'phase_dispatched', '1'),
        metric('situation', 'phase_closed', '4'),
        metric('situation', 'phase_legacy_closed', '1'),
      ]),
    );
    expect(v.steps!.map((s) => s.value)).toEqual(['2', '–', '1', '–', '–']);
    expect(v.numbers.map((n) => n.value)).toEqual(['3', '5']);
    expect(v.tile.words).toBe('active incidents');
  });
  it('gives each relief item a card, with its warehouse only when there is more than one', () => {
    const stock = (item: string, place: string, name: string, value: string) =>
      metric('relief', name, value, {
        label: `Sample ${item} / ${place} — ${name}`,
        dimensions: { warehouse_id: place, item_id: item, unit_code: 'sample_can' },
      } as Partial<ExecutiveMetric>);
    const one = [
      stock('milk', 'North', 'on_hand', '10.000'),
      stock('milk', 'North', 'reserved', '3'),
      stock('milk', 'North', 'quarantined', '2'),
    ];
    const v = reportView(report('evacuation', one));
    expect(v.relief!.items).toHaveLength(1);
    expect(v.relief!.items[0]).toMatchObject({ name: 'Sample milk', warehouse: '', onHand: '10', unit: 'cans', free: '5', reserved: '3' });
    expect(v.relief!.items[0]).not.toHaveProperty('held');
    expect(v.relief!.items[0].split.map((s) => s.grow)).toEqual([5, 3]);
    expect(v.relief!.people).toBe('');
    const two = reportView(report('evacuation', [...one, stock('milk', 'South', 'on_hand', '1')]));
    expect(two.relief!.items.map((i) => [i.warehouse, i.unit])).toEqual([
      ['North', 'cans'],
      ['South', 'can'],
    ]);
  });
  it('matrix S S2.84 (25 Dec 2026): says who checked in during the period, counting those who left since, when the report has it', () => {
    const v = reportView(
      report('evacuation', [
        metric('evacuation', 'people_checked_in_in_period', '12', { kind: 'Flow', unit: 'persons' } as Partial<ExecutiveMetric>),
        metric('evacuation', 'families_checked_in_in_period', '5', { kind: 'Flow', unit: 'families' } as Partial<ExecutiveMetric>),
      ]),
    );
    expect(v.relief!.came).toBe('12 people in 5 families checked in during this time, counting those who have left since.');
    expect(reportView(report('evacuation', [])).relief!.came).toBe('');
    expect(cameWords('1', null)).toBe('1 person checked in during this time, counting those who have left since.');
  });
  it('puts people in centers against the places there are', () => {
    const v = reportView(
      report('evacuation', [
        metric('evacuation', 'recorded_present_people', '11'),
        metric('evacuation', 'approved_capacity_people', '920'),
        metric('evacuation', 'capacity_residual_people', '909'),
      ]),
    );
    expect(v.relief).toMatchObject({ people: '11', places: '920', left: '909' });
    expect(v.relief!.share).toBeCloseTo(11 / 920);
  });
  it('fills one square per barangay for preparedness, with expired reviews apart', () => {
    const v = reportView(
      report('vulnerability', [
        metric('vulnerability', 'selected_preparedness_barangays', '4'),
        metric('vulnerability', 'current_validated_preparedness_barangays', '1'),
        metric('vulnerability', 'pending_preparedness_barangays', '1'),
        metric('vulnerability', 'stale_preparedness_barangays', '1'),
        metric('vulnerability', 'unassessed_preparedness_barangays', '1'),
      ]),
    );
    expect(v.ready!.cells.map((c) => c.state)).toEqual(['on', 'half', 'old', '']);
    expect(v.tile.words).toBe('of 4 barangays ready');
  });
  it('lists compared figures by their own name, without the ones neither report has', () => {
    const rows = compared(damage, ['4', null, null, null, null, '-5000', null]);
    expect(comparedFigures(rows, damage).map((r) => [r.label, r.current, r.change])).toEqual([
      ['families', '66', '+4'],
      ['families, not validated yet', '25', 'Not available'],
      ['people', '96', 'Not available'],
      ['houses_total', '5', 'Not available'],
      ['houses_partial', '17', 'Not available'],
      ['housing', '₱150,000', '−₱5,000'],
    ]);
    expect(comparedFigures(null, damage)).toEqual([]);
  });
  it('writes units and squares plainly', () => {
    expect([stockUnit('sample_pack', '1.000'), stockUnit('sample_pack', 3), stockUnit('kg', 2)]).toEqual(['pack', 'packs', 'kg']);
    // 28 Dec 2026: an office that wrote its unit as "packs" read "1 packs" in the report and its export.
    expect([stockUnit('packs', '1.000'), stockUnit('packs', 3), stockUnit('packs')]).toEqual(['pack', 'packs', 'packs']);
    expect([stockAmount('500.000'), stockAmount('3.625'), stockAmount(null)]).toEqual(['500', '3.625', '–']);
    expect(cellsOf([{ state: 'on', names: ['B'] }], ['A', 'B'])).toEqual([
      { name: 'B', state: 'on' },
      { name: 'A', state: '' },
    ]);
    expect(countCells([['half', 2]], 3).map((c) => c.state)).toEqual(['half', 'half', '']);
  });
});
