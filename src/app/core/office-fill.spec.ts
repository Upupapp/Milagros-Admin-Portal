import { fillWords, officeFor, sectionsWithQueues } from './office-fill';

describe('Offices from the role (owner, 18 Dec 2026)', () => {
  const offices = [
    { id: 'o1', name: 'Municipal Disaster Risk Reduction Management Office' },
    { id: 'o2', name: 'Municipal Social Welfare and Development Office' },
  ];
  it("finds the role's office in the office list by name, whatever the case", () => {
    expect(officeFor('municipal disaster risk reduction management office ', offices)?.id).toBe('o1');
    expect(officeFor('', offices)).toBeNull();
    expect(officeFor('Office of the Mayor', offices)).toBeNull();
  });
  it('knows which Sakuna sections have a queue that needs an office', () => {
    const tabs = { sakuna: { subs: ['command-and-response'], items: { 'Command & response': ['View'] } } };
    expect(sectionsWithQueues(tabs).map((d) => d.key)).toEqual(['command']);
    expect(sectionsWithQueues({})).toEqual([]);
  });
  it('says what was filled in one line', () => {
    expect(fillWords({ filled: ['Command & response', 'Damage & needs'], kept: [], needsSuperAdmin: [], noOffice: false }, 'MDRRMO')).toBe(
      'Their office for Command & response and Damage & needs is now MDRRMO.',
    );
    expect(fillWords({ filled: [], kept: [], needsSuperAdmin: ['Relief & logistics'], noOffice: false }, 'MDRRMO')).toBe(
      'Only the Super Admin can set their office for Relief & logistics.',
    );
  });
});
