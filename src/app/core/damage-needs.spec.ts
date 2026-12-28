import { needGroups, needOffice, needUnit } from './damage-needs';

describe('Matrix G G-DATA-3 damage needs', () => {
  it('gives each standard need one unit and the office that hands it out', () => {
    expect(needUnit('Food packs')).toBe('packs');
    expect(needUnit('Drinking water')).toBe('litres');
    expect(needUnit('Something else')).toBeNull();
    expect(needOffice('Food packs')?.short).toBe('MSWDO');
    expect(needOffice('Medicines')?.short).toBe('Health Office');
    expect(needOffice('Something else')).toBeNull();
  });

  it('totals each need and unit across barangays, largest first, and keeps a blank quantity apart', () => {
    const groups = needGroups([
      { id: 'a', barangay: 'Synthetic A', description: 'Food packs', quantity: '6', unit: 'packs' },
      { id: 'b', barangay: 'Synthetic B', description: 'food packs ', quantity: '8', unit: 'packs' },
      { id: 'b', barangay: 'Synthetic B', description: 'Drinking water', quantity: '60.5', unit: 'litres' },
      { id: 'c', barangay: 'Synthetic C', description: 'Blankets', quantity: null, unit: 'units' },
    ]);
    expect(groups.map((g) => [g.what, g.total, g.unit, g.office])).toEqual([
      ['Drinking water', '60.5', 'liters', 'MSWDO'],
      ['Food packs', '14', 'packs', 'MSWDO'],
      ['Blankets', '–', 'units', 'MSWDO'],
    ]);
    expect(groups[1].parts.map((p) => p.barangay + ' ' + p.quantity)).toEqual(['Synthetic A 6', 'Synthetic B 8']);
  });

  it('28 Dec 2026: a total of 1 reads in the singular', () => {
    const one = (description: string, unit: 'packs' | 'families' | 'persons' | 'litres' | 'kg') =>
      needGroups([{ id: 'a', barangay: 'Synthetic A', description, quantity: '1', unit }]).map((g) => g.total + ' ' + g.unit)[0];
    expect([
      one('Food packs', 'packs'),
      one('Repairs', 'families'),
      one('Beds', 'persons'),
      one('Water', 'litres'),
      one('Rice', 'kg'),
    ]).toEqual(['1 pack', '1 family', '1 person', '1 liter', '1 kg']);
  });
});
