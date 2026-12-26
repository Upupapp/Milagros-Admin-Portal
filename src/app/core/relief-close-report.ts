import { PrintSheet } from './print';
import { qtyUnit } from './relief-qty';

/**
 * DR-48 (Sakuna data review, 24 Dec 2026): closing a relief operation gives its report, the assistance part of the
 * DROMIC terminal report (due within 14 working days, DSWD MC 05 s.2024 pp. 11-12). It is built from what the operation's
 * page already reads: the families handed out to, the plan's rows (what each barangay was given, and to how many
 * families), and the requests still open now. Nothing is counted from sample rows and nothing is stored.
 */
export interface CloseReportSite {
  barangay: string;
  item: string;
  unit_code: string;
  /** Families handed out to at this site. */
  families: number;
  /** The quantity handed out, as the server gives it ("12" packs); null on an older server. */
  quantity: string | null;
}
export interface CloseReportInput {
  name: string;
  code: string;
  dates: string;
  reason: string | null;
  /** Families handed out to in the whole operation: a count (more: past what could be read), 'reading', or null. */
  families: { n: number; more: boolean } | 'reading' | null;
  /**
   * D2 (25 Dec 2026): the families are counted from the requests this person may open, which leave out other programs and
   * barangays (everyone but the Super Admin), so the report says so instead of passing the count off as the whole one.
   */
  ownOnly?: boolean;
  open: { approved: number; under_review: number; waiting: number } | null;
  sites: CloseReportSite[];
  /** The plan (`sites`) isn't here yet, or couldn't be read: never passed off as "nothing" or "no plan". */
  unread?: 'reading' | 'failed';
  /** P3-7 (26 Dec 2026): figures that could not be read again, so they are older than the print: from when ("26 Dec, 3:42 PM"). */
  olderFrom?: string;
}
export interface CloseReport {
  families: string;
  given: string;
  approved: string;
  pending: string;
  rows: { barangay: string; item: string; given: string; families: string }[];
}

const fam = (n: number) => (n === 1 ? '1 family' : n.toLocaleString('en-PH') + ' families');

export function closeReport(i: CloseReportInput): CloseReport {
  // Quantities by item across barangays, in whole units as the server gives them.
  const byItem = new Map<string, { unit: string; total: number }>();
  for (const s of i.sites) {
    const q = s.quantity === null ? NaN : Number(s.quantity);
    if (!Number.isFinite(q) || q <= 0) continue;
    const k = s.item + '|' + s.unit_code,
      was = byItem.get(k);
    byItem.set(k, { unit: s.unit_code, total: (was?.total ?? 0) + q });
  }
  const given = [...byItem.entries()].map(([k, v]) => qtyUnit(String(v.total), v.unit) + ' of ' + k.split('|')[0]).join('; ');
  return {
    families: i.families === 'reading' ? 'Counting…' : i.families ? fam(i.families.n) + (i.families.more ? ' or more' : '') : 'Not counted',
    given:
      given ||
      (i.unread ? (i.unread === 'reading' ? 'Reading…' : 'Could not be read') : i.sites.length ? 'Nothing yet' : 'Not by item: no plan'),
    approved: i.open ? fam(i.open.approved) : 'Not counted',
    pending: i.open ? fam(i.open.under_review + i.open.waiting) : 'Not counted',
    rows: i.sites.map((s) => ({
      barangay: s.barangay,
      item: s.item,
      given: s.quantity && Number(s.quantity) > 0 ? qtyUnit(s.quantity, s.unit_code) : 'None',
      families: fam(s.families),
    })),
  };
}

/** The same report on A4, for the MSWDO's file and the terminal report. */
export function closeReportSheet(i: CloseReportInput, by: string): PrintSheet {
  const r = closeReport(i),
    when = i.olderFrom ? 'on ' + i.olderFrom : 'when this was printed';
  return {
    title: 'Closing report: ' + i.name,
    lines: [
      i.code + ' · ' + i.dates,
      ...(i.reason ? ['Why it closed: ' + i.reason] : []),
      ...(i.olderFrom ? [`Not all figures could be read again when this was printed. The oldest are from ${i.olderFrom}.`] : []),
      'Families handed out to: ' + r.families,
      ...(i.ownOnly && i.families
        ? ['Only families in the relief programs and barangays open to the person who printed this page are counted']
        : []),
      'Handed out: ' + r.given,
      // 25 Dec 2026: these are counted now, not kept from the day it closed; packs approved before are still handed out after it.
      `Approved, not collected ${when}: ${r.approved}`,
      `Under review or waiting ${when}: ${r.pending}`,
    ],
    heads: [],
    rows: [],
    empty: '',
    by,
    sections: [
      {
        title: 'By barangay',
        heads: ['Barangay', 'Item', 'Handed out', 'Families'],
        rows: r.rows.map((x) => [x.barangay, x.item, x.given, x.families]),
        empty: i.unread ? 'The plan by barangay could not be read when this was printed.' : 'This operation had no plan by barangay.',
      },
    ],
  };
}
