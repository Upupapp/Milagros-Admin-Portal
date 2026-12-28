import { plainAllowance, plainQty, qtyUnit, unitFor } from './relief-qty';

describe('Flow 3 (16 Dec 2026): amounts read as plain numbers', () => {
  it('drops only the trailing zeros after the point', () => {
    expect(plainQty('47.000')).toBe('47');
    expect(plainQty('1.250')).toBe('1.25');
    expect(plainQty('100')).toBe('100');
    expect(plainQty('10.05')).toBe('10.05');
    expect(plainQty(null)).toBe('');
  });
});

describe('review run 3 (19 Dec 2026): a count noun takes its plural', () => {
  it('pluralises common count nouns when the amount is not 1', () => {
    expect(qtyUnit('100.000', 'pack')).toBe('100 packs');
    expect(qtyUnit('0', 'pack')).toBe('0 packs');
    expect(qtyUnit('1.000', 'pack')).toBe('1 pack');
    expect(qtyUnit(1, 'sack')).toBe('1 sack');
    expect(qtyUnit('2', 'box')).toBe('2 boxes');
    expect(qtyUnit('3', 'pouch')).toBe('3 pouches');
    expect(qtyUnit('12', 'piece')).toBe('12 pieces');
    expect(qtyUnit('5', 'food pack')).toBe('5 food packs');
    expect(qtyUnit('5', 'PACK')).toBe('5 PACKS');
    expect(qtyUnit('1.5', 'bottle')).toBe('1.5 bottles');
  });
  it('28 Dec 2026: a unit an office wrote in the plural loses its ending beside 1, and only there', () => {
    expect(qtyUnit('1.000', 'packs')).toBe('1 pack');
    expect(qtyUnit(1, 'boxes')).toBe('1 box');
    expect(qtyUnit('1', 'pouches')).toBe('1 pouch');
    expect(qtyUnit('1', 'food packs')).toBe('1 food pack');
    expect(qtyUnit('1', 'PACKS')).toBe('1 PACK');
    expect(qtyUnit('0', 'packs')).toBe('0 packs');
    expect(qtyUnit('15', 'packs')).toBe('15 packs');
    expect(unitFor('1', 'glass')).toBe('glass');
    expect(unitFor(null, 'packs')).toBe('packs');
  });
  it('leaves measures, unknown units and unknown amounts as they are', () => {
    for (const unit of ['kg', 'g', 'L', 'ml', 'litre', 'gallon', 'packs', 'pc']) expect(qtyUnit('25', unit)).toBe('25 ' + unit);
    expect(unitFor(null, 'pack')).toBe('pack');
    expect(unitFor('', 'pack')).toBe('pack');
    expect(unitFor('not a number', 'pack')).toBe('pack');
    expect(qtyUnit(null, 'pack')).toBe('pack');
    expect(unitFor('3', '')).toBe('');
  });
  it('28 Dec 2026: a sentence from a server that still writes "1 packs" reads "1 pack"; every other sentence stays', () => {
    expect(plainAllowance('Each family gets 1 packs of Family food pack every 7 days')).toBe(
      'Each family gets 1 pack of Family food pack every 7 days',
    );
    expect(plainAllowance('Each family gets up to 1 packs of Rice packs once a month')).toBe(
      'Each family gets up to 1 pack of Rice packs once a month',
    );
    for (const text of [
      'Each family gets 2 packs of Family food pack every 7 days',
      'Your family gets 1 pack of Family food pack every 3 days while you stay in an evacuation center',
      'Each family gets 2.5 kg of Rice once a month',
      'No amount is set.',
    ])
      expect(plainAllowance(text)).toBe(text);
  });
});
