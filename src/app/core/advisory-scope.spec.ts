import { advisoriesLeftOut, limitedArea, noAdvisoryLine } from './advisory-scope';

// Edge matrix M8 (25 Dec 2026). Where the words show is in the specs of the board, the disaster page and the Overview.
describe('what a limited person’s advisory lists leave out', () => {
  it('names their barangays, and nothing for staff who cover the whole town', () => {
    expect(limitedArea({ superAdmin: true, scope: ['Tawad'] })).toBe('');
    expect(limitedArea({ superAdmin: false, scope: 'lgu' })).toBe('');
    expect(limitedArea(null)).toBe('');
    expect(limitedArea({ scope: ['Tawad'] })).toBe('Barangay Tawad');
    expect(limitedArea({ scope: ['Tawad', 'Bacolod', 'Bara'] })).toBe('Barangays Tawad, Bacolod and Bara');
    // Too many to name in a sentence, or none given yet.
    expect(limitedArea({ scope: ['Tawad', 'Bacolod', 'Bara', 'Bangad'] })).toBe('your barangays');
    expect(limitedArea({ scope: [] })).toBe('your barangays');
  });

  it('never says that no advisory is in effect to someone who can’t see the town-wide ones', () => {
    expect(noAdvisoryLine('')).toBe('No advisory is in effect.');
    expect(noAdvisoryLine('', 'No advisories are in effect now.')).toBe('No advisories are in effect now.');
    expect(noAdvisoryLine('Barangay Tawad')).toBe(
      'No advisory that goes only to Barangay Tawad is in effect. One for the whole municipality may be: read it on Advisories & alerts, under “For the whole municipality”.',
    );
    expect(noAdvisoryLine('Barangay Tawad', '', 'Danger')).toContain('No Danger advisory that goes only to Barangay Tawad is in effect.');
    expect(advisoriesLeftOut('your barangays')).toContain('You see only the advisories that go to your barangays and nowhere else.');
  });
});
