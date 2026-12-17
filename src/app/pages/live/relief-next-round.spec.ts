import { describe, expect, it } from 'vitest';
import { disasterRoundName, regularRoundName } from './relief-next-round';

describe('Start the next round names', () => {
  it('names a regular round by its months', () => {
    const opens = Date.parse('2027-01-01T00:00:00+08:00'),
      closes = Date.parse('2027-04-01T00:00:00+08:00');
    expect(regularRoundName(opens, closes)).toBe('Regular relief, Jan–Mar 2027');
    expect(regularRoundName(Date.parse('2026-12-17T09:00:00+08:00'), Date.parse('2027-03-17T09:00:00+08:00'))).toBe(
      'Regular relief, Dec 2026–Mar 2027',
    );
  });
  it('names a typhoon round, and counts on from the current one', () => {
    expect(disasterRoundName('Typhoon Kristine', 'Regular relief, Jan–Mar 2027')).toBe('Typhoon Kristine relief, round 1');
    expect(disasterRoundName('Typhoon Kristine', 'Typhoon Kristine relief, round 1')).toBe('Typhoon Kristine relief, round 2');
    expect(disasterRoundName('', 'Anything')).toBe('Typhoon relief, round 1');
  });
});
