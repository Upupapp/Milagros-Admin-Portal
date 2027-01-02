import { HouseholdMember } from '../../core/residents-api';
import { ageCardsOf, householdSheet } from './household-view';

/** A sample member with only what a test needs. */
const member = (full_name: string, more: Partial<HouseholdMember> = {}): HouseholdMember => ({
  id: full_name,
  full_name,
  relationship_to_head: 'Sibling',
  sex: null,
  age: 30,
  occupation: null,
  linked_account_id: null,
  ...more,
});

describe('the age and sex figures of a household (2 Jan 2027)', () => {
  it('counts "Prefer not to say" on its own, never as female and never as not recorded', () => {
    const adults = (people: HouseholdMember[]) => ageCardsOf(people).cards.find((c) => c.name === 'Adults')!;
    const four = [member('A', { sex: 'Male' }), member('B', { sex: 'Female' }), member('C', { sex: 'Prefer not' }), member('D')];
    expect(adults(four)).toMatchObject({ n: '4', male: '1', female: '1', extra: ['1 no sex', '1 prefers not to say'] });
    expect(ageCardsOf(four)).toMatchObject({ women: 1, men: 1 });
    expect(adults([...four, member('E', { sex: 'Prefer not' })]).extra).toEqual(['1 no sex', '2 prefer not to say']);
    expect(adults([member('A', { sex: 'Male' })]).extra).toEqual([]);
  });
});

describe('the sheet of "Print this household" (2 Jan 2027)', () => {
  const sheet = (families: { name: string; rows: HouseholdMember[] }[]) =>
    householdSheet({ name: 'Santos', lines: ['Barangay Tawad'], info: { water_source: 'Deep Well' }, families, by: 'MSWDO staff' });

  it('has the home first and each family in a table of its own, with the day somebody died or moved out', () => {
    const s = sheet([
      {
        name: 'Santos',
        rows: [
          member('Pedro Santos', {
            relationship_to_head: 'Head',
            sex: 'Male',
            occupation: 'Farmer',
            classes: ['Farmer', '4Ps Beneficiary'],
          }),
          member('Liza Santos', { deceased_on: '2026-11-18' }),
          member('Ana Santos', { age: null, moved_out_on: '2026-11-10', moved_to: 'Masbate City' }),
        ],
      },
      { name: 'Reyes', rows: [member('Jose Reyes')] },
    ]);
    expect([s.title, s.confidential, s.by]).toEqual(['Santos household', true, 'MSWDO staff']);
    expect(s.sections!.map((x) => x.title)).toEqual(['Home', 'Santos family', 'Reyes family']);
    // two facts on each line
    const home = s.sections![0].rows.flatMap((r) => [r.slice(0, 2), r.slice(2)]);
    expect(home).toContainEqual(['Water', 'Deep well']);
    expect(home).toContainEqual(['Income', 'Not recorded']);
    expect(s.sections![0].rows.every((r) => r.length === 4)).toBe(true);
    expect(s.sections![1].lines).toEqual(['3 people listed']);
    expect(s.sections![2].lines).toEqual(['1 person listed']);
    expect(s.sections![1].rows.map((r) => r[0])).toEqual([
      'Pedro Santos',
      'Liza Santos (deceased 18 Nov 2026)',
      'Ana Santos (moved out 10 Nov 2026 to Masbate City)',
    ]);
    // 4Ps without a year says only that, in the order the page shows the sectors.
    expect(s.sections![1].rows[0].slice(1)).toEqual(['Head', 'Male', 30, 'Farmer', '4Ps beneficiary, Farmer']);
    expect(s.sections![1].rows[2].slice(1)).toEqual(['Sibling', 'Not recorded', 'Not recorded', 'Not recorded', 'None recorded']);
  });

  it('says so when nobody is listed in a family', () => {
    expect(sheet([{ name: 'Santos', rows: [] }]).sections![1]).toMatchObject({ rows: [], empty: 'Nobody is listed in this family.' });
  });
});
