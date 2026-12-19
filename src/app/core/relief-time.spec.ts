import { reliefLocalTime, reliefNowToMinute, reliefTimeFromPHT } from './relief-time';
describe('relief occurred-time drafts', () => {
  it('represents blank, partial and invalid wall-time as empty without throwing', () => {
    for (const value of ['', '2026-10-', '2026-10-15T', '2026-02-30T12:00', '2026-10-15T25:00', 'nonsense'])
      expect(reliefTimeFromPHT(value)).toBe('');
    for (const value of ['', 'invalid']) expect(reliefLocalTime(value)).toBe('');
  });
  it('maps explicit PHT to UTC and roundtrips with seconds independent of host timezone', () => {
    expect(reliefTimeFromPHT('2026-10-15T20:00')).toBe('2026-10-15T12:00:00.000Z');
    expect(reliefTimeFromPHT('2026-10-15T00:00:05')).toBe('2026-10-14T16:00:05.000Z');
    expect(reliefLocalTime('2026-10-14T16:00:05.000Z')).toBe('2026-10-15T00:00:05');
  });
});
describe('review run 3 (19 Dec 2026): default times', () => {
  it('starts at now, to the minute, never in the future; a re-check default lies ahead', () => {
    const now = Date.parse('2026-12-18T23:35:42.500Z');
    expect(reliefNowToMinute(0, now)).toBe('2026-12-18T23:35:00.000Z');
    expect(reliefLocalTime(reliefNowToMinute(0, now))).toBe('2026-12-19T07:35:00');
    expect(reliefNowToMinute(365, now)).toBe('2027-12-18T23:35:00.000Z');
    expect(Date.parse(reliefNowToMinute())).toBeLessThanOrEqual(Date.now());
  });
});
