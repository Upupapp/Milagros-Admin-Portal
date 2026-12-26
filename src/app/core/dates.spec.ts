import { inZone } from '../../testing/in-zone';
import {
  ago,
  dateLong,
  dateShort,
  dateTime,
  dayLabel,
  dayTime,
  daysAgo,
  exactDateTime,
  fileDateTime,
  fmtDate,
  fromManilaInput,
  instant,
  manilaDay,
  manilaInput,
  manilaMidnight,
  manilaOffset,
  monthIn,
  monthYear,
  realDate,
  timeLeft,
  timeOfDay,
  today,
  weekday,
} from './dates';

/**
 * Standards batch 1 (owner, 6 Dec 2026): day first, 12-hour, always Manila time, whatever the browser's zone; no
 * month-first dates, no 24-hour clock and no "PHT" label on screen. Files and spreadsheet cells use YYYY-MM-DD.
 */
describe('dates: the one date helper', () => {
  // 2026-11-24 15:42:05 in Manila is 07:42:05 UTC.
  const at = '2026-11-24T07:42:05.000Z';

  it('reads every date in Manila time: a UTC instant past 4 PM is the next Manila day', () => {
    expect(fmtDate('2026-10-14T16:05:00.000Z')).toBe('15 Oct 2026');
    expect(dateTime('2026-10-14T16:05:00.000Z')).toBe('15 Oct 2026, 12:05 AM');
    expect(dateTime('2026-12-31T16:30:00Z')).toBe('1 Jan 2027, 12:30 AM');
    expect(manilaDay('2026-10-14T16:05:00.000Z')).toBe('2026-10-15');
    // A timestamp without a zone is Manila wall time, not the browser's.
    expect(dateTime('2026-11-24T15:42')).toBe('24 Nov 2026, 3:42 PM');
    expect(instant('2026-11-24')).toBe(Date.parse('2026-11-24T00:00:00+08:00'));
  });

  it('writes dates day first', () => {
    expect(fmtDate('2027-05-17')).toBe('17 May 2027');
    expect(fmtDate(at)).toBe('24 Nov 2026');
    expect(dateShort(at, '2026-12-06T00:00:00Z')).toBe('24 Nov');
    expect(dateShort('2025-11-24T07:42:05Z', '2026-12-06T00:00:00Z')).toBe('24 Nov 2025');
    expect(dateLong(at)).toBe('24 November 2026');
    expect(monthYear('2026-11-01')).toBe('Nov 2026');
    expect(weekday(at)).toBe('Tue');
    expect(weekday(at, true)).toBe('Tuesday');
    expect(today('2026-10-02T17:00:00Z')).toBe('3 Oct 2026');
    expect(monthIn(3, '2026-10-02T17:00:00Z')).toBe('Oct 2029');
    for (const s of [fmtDate(at), dateTime(at), dateShort(at), dayTime(at), exactDateTime(at)])
      expect(s).not.toMatch(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/);
  });

  it('writes times on the 12-hour clock with AM and PM', () => {
    expect(timeOfDay(at)).toBe('3:42 PM');
    expect(timeOfDay('2026-11-23T16:05:00Z')).toBe('12:05 AM');
    expect(timeOfDay('2026-11-24T04:00:00Z')).toBe('12:00 PM');
    expect(dateTime(at)).toBe('24 Nov 2026, 3:42 PM');
    expect(dayTime(at, '2026-12-06T00:00:00Z')).toBe('24 Nov, 3:42 PM');
    expect(dayTime('2025-11-24T07:42:05Z', '2026-12-06T00:00:00Z')).toBe('24 Nov 2025, 3:42 PM');
  });

  it('keeps seconds for audit records, day first, with no zone label', () => {
    expect(exactDateTime('2026-10-14T16:05:00.000Z')).toBe('15 Oct 2026, 12:05:00 AM');
    expect(exactDateTime(at)).toBe('24 Nov 2026, 3:42:05 PM');
    expect(exactDateTime(at)).not.toMatch(/PHT|UTC/);
    expect(exactDateTime('not a date')).toBe('Not recorded');
    expect(exactDateTime('')).toBe('Not recorded');
  });

  it('writes file and spreadsheet dates as YYYY-MM-DD and a 24-hour Manila time', () => {
    expect(manilaDay(at)).toBe('2026-11-24');
    expect(fileDateTime(at)).toBe('2026-11-24 15:42');
    expect(manilaMidnight('2026-11-24T20:00:00Z')).toBe('2026-11-24T16:00:00.000Z');
  });

  it('says relative times: just now, min, h, Yesterday, then the date (with the year in another year)', () => {
    const now = Date.parse(at);
    expect(ago(now - 20_000, now)).toBe('just now');
    expect(ago(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(ago('2026-11-23T02:00:00Z', now)).toBe('Yesterday');
    expect(ago('2026-11-20T02:00:00Z', now)).toBe('20 Nov');
    expect(ago('2025-11-20T02:00:00Z', now)).toBe('20 Nov 2025');
    // Just after Manila midnight, an hour earlier is already Yesterday.
    expect(ago('2026-11-23T15:30:00Z', '2026-11-23T16:10:00Z')).toBe('40 min ago');
    expect(ago('2026-11-23T14:30:00Z', '2026-11-23T16:10:00Z')).toBe('Yesterday');
  });

  it('labels days: Today, Yesterday, then the weekday and date', () => {
    const now = Date.parse(at);
    expect(dayLabel('2026-11-24T00:30:00Z', now)).toBe('Today');
    expect(dayLabel('2026-11-23T00:30:00Z', now)).toBe('Yesterday');
    expect(dayLabel('2026-11-17T00:30:00Z', now)).toBe('Tue 17 Nov');
    expect(dayLabel('2025-11-17T00:30:00Z', now)).toBe('Mon 17 Nov 2025');
  });

  it('returns text that is not a date as it is, and nothing for a missing value', () => {
    expect(fmtDate('Not recorded')).toBe('Not recorded');
    expect(dateTime('Pending')).toBe('Pending');
    expect(dateTime('2026-10-14')).toBe('14 Oct 2026');
    expect(dateTime(null)).toBe('');
    expect(dateTime(undefined)).toBe('');
    expect(fmtDate('')).toBe('');
    expect(fmtDate('2026-02-31')).toBe('2026-02-31');
  });

  it('N8, N11 (25 Dec 2026): a day that does not exist is not a day, and never an error', () => {
    for (const good of ['2026-02-28', '2024-02-29', '2026-12-31']) expect(realDate(good)).toBe(true);
    for (const bad of [
      '2026-13-40',
      '2026-12-32',
      '2026-00-10',
      '2026-02-31',
      '2026-2-3',
      '2026-12-25T00:00',
      'bogus',
      '',
      null,
      undefined,
    ])
      expect(realDate(bad)).toBe(false);
  });

  it('reads a typed date and time as Manila time, even in a browser elsewhere, and fills fields back in Manila time', async () => {
    await inZone('America/New_York', () => {
      expect(new Date(2026, 9, 17, 12).toISOString()).toBe('2026-10-17T16:00:00.000Z');
      expect(fromManilaInput('2026-10-17T12:00')).toBe('2026-10-17T04:00:00.000Z');
      expect(fromManilaInput('2026-10-17T00:00:05.25')).toBe('2026-10-16T16:00:05.250Z');
      // 2:30 AM on 8 Mar 2026 does not exist in New York; in Manila it does.
      expect(fromManilaInput('2026-03-08T02:30')).toBe('2026-03-07T18:30:00.000Z');
      for (const bad of ['', '2026-02-30T12:00', '2026-10-17T25:00', '2026-10-17 12:00', 'not a date'])
        expect(fromManilaInput(bad)).toBeNull();
      // Test matrix D2.5, D7.2: what is typed goes to the API with Manila's offset, whatever the browser's zone.
      expect(manilaOffset('2026-12-24T03:15')).toBe('2026-12-24T03:15:00+08:00');
      expect(manilaOffset('2026-12-24T03:15:30')).toBe('2026-12-24T03:15:30+08:00');
      for (const bad of ['', '2026-02-30T12:00', '24 Dec 2026 3:15 AM']) expect(manilaOffset(bad)).toBeNull();
      expect(manilaInput('2026-10-17T04:00:00.000Z')).toBe('2026-10-17T12:00');
      expect(manilaInput('2026-10-16T16:00:05.250Z')).toBe('2026-10-17T00:00:05.250');
      expect(manilaInput(null)).toBe('');
    });
  });
  it('counts down a short hold, such as a physical confirmation, and says nothing once it has passed (E2E 11 Dec 2026)', () => {
    const at = '2026-12-11T02:16:00.000Z',
      t = Date.parse(at);
    expect(timeLeft(at, t - 100_000)).toBe('1 min 40 s left');
    expect(timeLeft(at, t - 120_000)).toBe('2 min left');
    expect(timeLeft(at, t - 45_000)).toBe('45 s left');
    expect(timeLeft(at, t - 400)).toBe('1 s left');
    expect(timeLeft(at, t)).toBe('');
    expect(timeLeft(at, t + 5000)).toBe('');
    expect(timeLeft(null, t)).toBe('');
  });
  it('says how many Manila days ago a day was: today, yesterday, 7 days ago (Ella, 20 Dec 2026)', () => {
    const now = '2026-12-20T03:00:00.000Z';
    expect(daysAgo('2026-12-20', now)).toBe('today');
    expect(daysAgo('2026-12-19', now)).toBe('yesterday');
    expect(daysAgo('2026-12-13', now)).toBe('7 days ago');
    // 11:30 PM on 19 Dec in Manila is yesterday there, though it is the same UTC day as 20 Dec 3 AM Manila.
    expect(daysAgo('2026-12-19T15:30:00.000Z', '2026-12-19T19:00:00.000Z')).toBe('yesterday');
    expect(daysAgo('2026-12-21', now)).toBe('');
    expect(daysAgo('not a date', now)).toBe('');
  });
});
