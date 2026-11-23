import { formatPHT, manilaDateTime, manilaShort } from './dates';

/**
 * The three Manila formats that used to live in plain-words.ts, disasters-api.ts and command-review.ts. They moved to
 * dates.ts unchanged: these are the strings they gave before the move.
 */
describe('Manila date formats moved to dates.ts', () => {
  it('manilaDateTime: date, year and 12-hour time; a bare date or anything else as it is', () => {
    expect(manilaDateTime('2026-10-14T16:05:00.000Z')).toBe('Oct 15, 2026, 12:05 AM');
    expect(manilaDateTime('2026-09-20T04:30:00Z')).toBe('Sep 20, 2026, 12:30 PM');
    expect(manilaDateTime('2026-12-31T16:30:00Z')).toBe('Jan 1, 2027, 12:30 AM');
    expect(manilaDateTime('2026-10-14')).toBe('2026-10-14');
    expect(manilaDateTime('not a date')).toBe('not a date');
    expect(manilaDateTime('')).toBe('');
    expect(manilaDateTime(null)).toBe('');
    expect(manilaDateTime(undefined)).toBe('');
  });

  it('manilaShort: day and time without the year, a bare date at Manila midnight', () => {
    expect(manilaShort('2026-10-14T16:05:00.000Z')).toBe('Oct 15, 12:05 AM');
    expect(manilaShort('2026-12-31T16:30:00Z')).toBe('Jan 1, 12:30 AM');
    expect(manilaShort('2026-10-14')).toBe('Oct 14, 8:00 AM');
    expect(() => manilaShort('not a date')).toThrow(RangeError);
  });

  it('formatPHT: seconds, 24-hour time and the zone in full; "Not recorded" otherwise', () => {
    expect(formatPHT('2026-10-14T16:05:00.000Z')).toBe('Oct 15, 2026, 00:05:00 PHT (UTC+8)');
    expect(formatPHT('2026-09-20T04:30:00Z')).toBe('Sep 20, 2026, 12:30:00 PHT (UTC+8)');
    expect(formatPHT('not a date')).toBe('Not recorded');
    expect(formatPHT('')).toBe('Not recorded');
  });
});
