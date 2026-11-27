/** Month names as the portal writes them: "8 Jun 1990", "Dec 2027". */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2027-05-17 becomes 17 May 2027, the same on every device. Anything else is returned as it is. */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : iso;
}

/** Today as "3 Oct 2026". */
export function today(d = new Date()): string {
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}

/** The month a given number of years from now, as "Oct 2029". */
export function monthIn(years: number, d = new Date()): string {
  return MONTHS[d.getMonth()] + ' ' + (d.getFullYear() + years);
}

/**
 * An ISO timestamp as a Manila date and time, "17 Nov 2026, 3:42 PM", the same on every device. A bare date keeps its
 * date only; anything that is not a date is returned as it is.
 */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return fmtDate(iso);
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return (
    p['day'] +
    ' ' +
    MONTHS[Number(p['month']) - 1] +
    ' ' +
    p['year'] +
    ', ' +
    p['hour'] +
    ':' +
    p['minute'] +
    ' ' +
    String(p['dayPeriod']).toUpperCase()
  );
}

/** True for a timestamp that is missing or at (or before) 1 Jan 1970: a placeholder, not a real date. */
export function placeholderDate(iso: string | null | undefined): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  return !Number.isFinite(t) || t <= 0;
}

/**
 * An ISO timestamp as a Manila date and time in the browser's words for en-PH ("Nov 11, 2026, 4:09 PM"). A bare date or
 * anything else is returned as it is. (Moved here from `plain-words.ts`.)
 */
export function manilaDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso) || !Number.isFinite(t)) return iso;
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(t));
}

/** Manila day and time without the year ("Nov 19, 2:05 PM"). (Moved here from `disasters-api.ts`.) */
export const manilaShort = (iso: string) =>
  new Intl.DateTimeFormat('en-PH', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }).format(
    new Date(iso),
  );

/**
 * A timestamp with seconds, 24-hour, and the zone said in full ("Oct 15, 2026, 00:05:00 PHT (UTC+8)"), for records where
 * the exact moment matters; "Not recorded" when there is none. (Moved here from `command-review.ts`.)
 */
export function formatPHT(value: string): string {
  const d = new Date(value);
  return Number.isFinite(d.getTime())
    ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Manila', hourCycle: 'h23' }).format(d) +
        ' PHT (UTC+8)'
    : 'Not recorded';
}

/** The day a time falls on in Milagros (Asia/Manila), as YYYY-MM-DD. */
export const manilaDay = (t: number | string) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
/** Midnight of today in Milagros, as an ISO time. */
export const manilaMidnight = (now = Date.now()) => new Date(manilaDay(now) + 'T00:00:00+08:00').toISOString();
/** "Today", "Yesterday", or "Tue 24 Nov", in Milagros time. */
export function dayLabel(iso: string, now = Date.now()): string {
  const d = manilaDay(iso);
  if (d === manilaDay(now)) return 'Today';
  if (d === manilaDay(now - 86_400_000)) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-PH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Manila' });
}
