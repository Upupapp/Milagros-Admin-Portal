import { Pipe, PipeTransform } from '@angular/core';

/**
 * The portal's one date helper (standards batch 1, owner, 6 Dec 2026). Every date or time a person sees goes through
 * here: day first ("24 Nov 2026"), 12-hour clock ("3:42 PM"), always Manila time (Asia/Manila, UTC+8 all year, no
 * daylight saving), whatever the browser's zone. Files and spreadsheet cells use "2026-11-24" and "2026-11-24 15:42".
 *
 * Every function takes an ISO timestamp (one without a zone is Manila wall time), a bare "YYYY-MM-DD" date (that day in
 * Manila), epoch milliseconds or a Date.
 * Text that is not a date is returned as it is (so a server's "Not recorded" stays); a missing value gives "".
 */

/** Month names as the portal writes them: "8 Jun 1990", "Dec 2027". */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Month names in full, for printed documents: "24 November 2026". */
export const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export type When = string | number | Date | null | undefined;

const MANILA = 8 * 3_600_000;
const DAY = 86_400_000;
const BARE = /^(\d{4})-(\d{2})-(\d{2})$/;
const STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
/** A timestamp that names its zone; one that does not is Manila wall time. */
const ZONE = /(Z|[+-]\d{2}:?\d{2})$/i;

/** The instant of a value in epoch milliseconds, or null when it is not a date. A bare date is Manila midnight. */
export function instant(v: When): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = v.trim();
  const b = BARE.exec(s);
  if (b) {
    const t = Date.UTC(+b[1], +b[2] - 1, +b[3]) - MANILA;
    const back = new Date(t + MANILA);
    return back.getUTCDate() === +b[3] && back.getUTCMonth() === +b[2] - 1 ? t : null;
  }
  if (!STAMP.test(s)) return null;
  const t = Date.parse(s.replace(' ', 'T') + (ZONE.test(s) ? '' : '+08:00'));
  return Number.isFinite(t) ? t : null;
}

/**
 * A real calendar day as an address or a date box gives it ("2026-02-28"), or false: 2026-02-31, 2026-13-40 and text are
 * not days. Edge cases N8, N11 (25 Dec 2026): the one check for a typed or linked day; the older copies threw on an
 * impossible month or day instead of answering false, which broke the page while it was drawn.
 */
export const realDate = (v: unknown): v is string => typeof v === 'string' && BARE.test(v) && instant(v) !== null;

/** Manila calendar and clock parts of an instant. */
function parts(t: number) {
  const x = new Date(t + MANILA);
  return {
    y: x.getUTCFullYear(),
    mo: x.getUTCMonth(),
    d: x.getUTCDate(),
    h: x.getUTCHours(),
    mi: x.getUTCMinutes(),
    s: x.getUTCSeconds(),
    wd: x.getUTCDay(),
  };
}
const two = (n: number) => String(n).padStart(2, '0');
const clock = (p: ReturnType<typeof parts>, seconds = false) =>
  ((p.h + 11) % 12) + 1 + ':' + two(p.mi) + (seconds ? ':' + two(p.s) : '') + (p.h < 12 ? ' AM' : ' PM');
/** The value as it was given when it is text but not a date; "" when it is missing. */
const asIs = (v: When) => (typeof v === 'string' ? v : '');

/** "24 Nov 2026": a date in a sentence or a table. */
export function fmtDate(v: When): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const p = parts(t);
  return p.d + ' ' + MONTHS[p.mo] + ' ' + p.y;
}

/** "24 Nov": a date of this year where space is tight. Another year keeps its year ("24 Nov 2025"). */
export function dateShort(v: When, now: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const p = parts(t);
  return p.d + ' ' + MONTHS[p.mo] + (p.y === parts(instant(now) ?? Date.now()).y ? '' : ' ' + p.y);
}

/** "24 November 2026": printed documents and certificates. */
export function dateLong(v: When): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const p = parts(t);
  return p.d + ' ' + MONTHS_LONG[p.mo] + ' ' + p.y;
}

/** "Nov 2026": a month on a chart or a card's validity. */
export function monthYear(v: When): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const p = parts(t);
  return MONTHS[p.mo] + ' ' + p.y;
}

/** "Tue", or "Tuesday" when `long`. */
export function weekday(v: When, long = false): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  return (long ? WEEKDAYS_LONG : WEEKDAYS)[parts(t).wd];
}

/** "3:42 PM". */
export function timeOfDay(v: When): string {
  const t = instant(v);
  return t === null ? asIs(v) : clock(parts(t));
}

/** "24 Nov 2026, 3:42 PM". A bare date keeps its date only. */
export function dateTime(v: When): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  if (typeof v === 'string' && BARE.test(v.trim())) return fmtDate(t);
  return fmtDate(t) + ', ' + clock(parts(t));
}

/** "24 Nov, 3:42 PM" this year, "24 Nov 2025, 3:42 PM" another year: a date and time where space is tight. */
export function dayTime(v: When, now: When = Date.now()): string {
  const t = instant(v);
  return t === null ? asIs(v) : dateShort(t, now) + ', ' + clock(parts(t));
}

/**
 * After an error, when what was read before is still on the screen: from when that is. '' when nothing was read yet.
 * P3-7 (26 Dec 2026): a refresh that fails leaves the last rows and figures, and never lets them pass for new ones.
 */
export const shownFrom = (at: When): string => (at ? ' What you see is from ' + dayTime(at) + '.' : '');

/** The earliest of these ISO times ('' when there is none): from when a page is whose parts were read one by one. */
export const oldest = (times: string[]): string => times.filter(Boolean).sort()[0] ?? '';

/**
 * "15 Oct 2026, 12:05:05 AM": the exact instant, with seconds, for audit and legal records (incident command, relief,
 * damage, centre and access records). "Not recorded" when there is none.
 */
export function exactDateTime(v: When): string {
  const t = instant(v);
  return t === null ? 'Not recorded' : fmtDate(t) + ', ' + clock(parts(t), true);
}

/** "2026-11-24": file names, spreadsheet cells, date inputs and grouping keys (Manila day). */
export function manilaDay(v: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return '';
  const p = parts(t);
  return p.y + '-' + two(p.mo + 1) + '-' + two(p.d);
}
/** The Manila date of an instant for a file or a spreadsheet cell, "2026-11-24" (same as `manilaDay`). */
export const fileDate = manilaDay;
/** "2026-11-24 15:42": a Manila date and time in a spreadsheet cell or an export. */
export function fileDateTime(v: When): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const p = parts(t);
  return manilaDay(t) + ' ' + two(p.h) + ':' + two(p.mi);
}

/**
 * A date and time typed in a field ("2026-10-17T12:00", seconds and milliseconds optional) always means Manila time,
 * whatever the browser's zone: the instant it names, as an ISO string, or null when it is not a real date and time.
 */
export function fromManilaInput(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(s ?? '');
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map((x) => Number(x ?? 0)),
    ms = Number((m[7] ?? '').padEnd(3, '0'));
  const t = Date.UTC(y, mo - 1, d, h, mi, sec, ms) - MANILA,
    p = parts(t);
  return p.y === y && p.mo === mo - 1 && p.d === d && p.h === h && p.mi === mi && p.s === sec ? new Date(t).toISOString() : null;
}
/**
 * A date and time typed in a field, as the API takes it with Manila's offset: "2026-12-24T03:15" becomes
 * "2026-12-24T03:15:00+08:00" (test matrix D2.5, D7.2). Null when it is not a real date and time.
 */
export function manilaOffset(s: string): string | null {
  if (!fromManilaInput(s)) return null;
  const [day, time] = s.split('T');
  return day + 'T' + (time.length === 5 ? time + ':00' : time.slice(0, 8)) + '+08:00';
}
/** An instant as the Manila value of a date-and-time field: "2026-10-17T12:00", with seconds and milliseconds when set. */
export function manilaInput(v: When): string {
  const t = instant(v);
  if (t === null) return '';
  const p = parts(t),
    ms = (((t % 1000) + 1000) % 1000) as number;
  return (
    manilaDay(t) + 'T' + two(p.h) + ':' + two(p.mi) + (p.s || ms ? ':' + two(p.s) : '') + (ms ? '.' + String(ms).padStart(3, '0') : '')
  );
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", then "24 Nov" (or "24 Nov 2025" in another year). */
export function ago(v: When, now: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const n = instant(now) ?? Date.now();
  const min = Math.floor((n - t) / 60_000);
  if (min < -1) return dayTime(t, n);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  if (manilaDay(t) === manilaDay(n)) return Math.floor(min / 60) + ' h ago';
  if (manilaDay(t) === manilaDay(n - DAY)) return 'Yesterday';
  return dateShort(t, n);
}

/**
 * "1 min 40 s left", "1 min left", "45 s left" until an instant a few minutes away (a short hold, such as a physical
 * confirmation); '' once it has passed, or when there is none.
 */
export function timeLeft(v: When, now: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return '';
  const s = Math.ceil((t - (instant(now) ?? Date.now())) / 1000);
  if (s <= 0) return '';
  const m = Math.floor(s / 60),
    r = s % 60;
  return [m ? m + ' min' : '', r ? r + ' s' : ''].filter(Boolean).join(' ') + ' left';
}

/** "Today", "Yesterday", or "Tue 24 Nov" (with the year in another year), in Milagros time. */
export function dayLabel(v: When, now: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return asIs(v);
  const n = instant(now) ?? Date.now();
  const d = manilaDay(t);
  if (d === manilaDay(n)) return 'Today';
  if (d === manilaDay(n - DAY)) return 'Yesterday';
  return weekday(t) + ' ' + dateShort(t, n);
}

/**
 * "today", "yesterday", "7 days ago" for a Manila day (Ella, 20 Dec 2026: "claimed 7 days ago"), counted in whole
 * Manila days; "" when it is not a date or is still to come. Shown with the date beside it.
 */
export function daysAgo(v: When, now: When = Date.now()): string {
  const t = instant(v);
  if (t === null) return '';
  const days = Math.round(((instant(manilaDay(now)) ?? 0) - (instant(manilaDay(t)) ?? 0)) / DAY);
  if (days < 0) return '';
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
}

/** Today as "3 Oct 2026" (Manila). */
export function today(d: When = Date.now()): string {
  return fmtDate(instant(d) ?? Date.now());
}

/** The month a given number of years from now, as "Oct 2029" (Manila). */
export function monthIn(years: number, d: When = Date.now()): string {
  const p = parts(instant(d) ?? Date.now());
  return MONTHS[p.mo] + ' ' + (p.y + years);
}

/** True for a timestamp that is missing or at (or before) 1 Jan 1970: a placeholder, not a real date. */
export function placeholderDate(iso: string | null | undefined): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  return !Number.isFinite(t) || t <= 0;
}

/** Midnight of today in Milagros, as an ISO time. */
export const manilaMidnight = (now: When = Date.now()) => new Date(instant(manilaDay(now))!).toISOString();

/**
 * Dates in templates, through this file (never Angular's `date` pipe, which writes month first in the browser's zone):
 * `{{ at | manila }}` "24 Nov 2026, 3:42 PM"; `'exact'` keeps the seconds for audit records ("24 Nov 2026, 3:42:05 PM");
 * `'time'` "3:42 PM".
 */
@Pipe({ name: 'manila' })
export class ManilaPipe implements PipeTransform {
  transform(v: When, style: 'dateTime' | 'exact' | 'time' = 'dateTime'): string {
    return style === 'exact' ? exactDateTime(v) : style === 'time' ? timeOfDay(v) : dateTime(v);
  }
}

/** "8:00 AM" as a time field holds it ("08:00"); '' for words that are not one time of day. */
export function clockOf(words: string): string {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([ap])\.?m\.?\s*$/i.exec(words);
  if (!m || +m[1]! < 1 || +m[1]! > 12 || +m[2]! > 59) return '';
  return String((+m[1]! % 12) + (m[3]!.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0') + ':' + m[2];
}
/** A time field's "08:00" in the words residents read, "8:00 AM"; '' for an empty field. */
export function timeWords(clock: string): string {
  const [h, m] = clock.split(':');
  return h && m ? (+h % 12 || 12) + ':' + m + (+h < 12 ? ' AM' : ' PM') : '';
}
