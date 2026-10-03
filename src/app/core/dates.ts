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
