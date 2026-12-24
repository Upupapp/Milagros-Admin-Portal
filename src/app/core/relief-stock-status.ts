import { manilaDay } from './dates';
import type { StockLot } from './relief-stock-api';

/**
 * One status for a batch's stock, as the redesign brief lists them (Ella, 21 Dec 2026): Available (read "In stock" since
 * 22 Dec, so it is not mistaken for the Free to give figure), Low, Out, Not counted, Expired; Expired reads as
 * Inventory's Status filter names it (master table, 22 Dec 2026). Free to give is the server's available figure.
 *
 * Order matters: a batch never counted is Uncounted (never "Out", since nobody knows it holds nothing); an expired batch
 * is Expired whatever it holds; then nothing left to give is Out.
 *
 * The website never shows stock kept back as a status of its own (Ella, 22 Dec 2026): there is no Set aside status.
 */
export type StockStatus = 'available' | 'low' | 'out' | 'uncounted' | 'expired';

export const STOCK_STATUS: Record<StockStatus, { label: string; tone: string; title: string }> = {
  available: { label: 'In stock', tone: 'tone-green', title: 'Goods are ready to give, above the low-stock level.' },
  low: { label: 'Low', tone: 'tone-gold', title: 'At or below the low-stock level. Receive more soon.' },
  out: { label: 'Out', tone: 'tone-rose', title: 'Nothing left to give from this batch.' },
  uncounted: { label: 'Not counted', tone: 'tone-slate', title: 'Not counted yet. Count it before giving from it.' },
  expired: { label: 'Expired', tone: 'tone-rose', title: 'Past its expiry date. Do not give from this batch.' },
};

const zero = (d: string | null) => d !== null && Number(d) === 0;

export function stockStatus(
  l: Pick<StockLot, 'balance' | 'opening' | 'expiry_kind' | 'expires_on'>,
  now: number = Date.now(),
): StockStatus {
  const b = l.balance;
  if (l.opening.state === 'unknown' || b.on_hand === null || b.available === null) return 'uncounted';
  if (l.expiry_kind === 'known' && l.expires_on && l.expires_on < manilaDay(now)) return 'expired';
  if (zero(b.available)) return 'out';
  return b.low_stock === true ? 'low' : 'available';
}

/**
 * DR-54 (Sakuna data review, 24 Dec 2026): "Use first" for goods that expire within 3 months and can still be given, so
 * they go out before newer stock (DSWD AO 02 s.2021, pp. 7, 14, 18: first expiry, first out; the review's [S4]). It is a
 * marker beside the status, not a status of its own: the batch is still In stock or Low. The hand-out counter already
 * starts on the batch that expires first (`firstExpiryFirst`, 19 Dec 2026).
 */
export const USE_FIRST_DAYS = 90;
export function useFirst(l: Pick<StockLot, 'balance' | 'opening' | 'expiry_kind' | 'expires_on'>, now: number = Date.now()): boolean {
  const status = stockStatus(l, now);
  if ((status !== 'available' && status !== 'low') || l.expiry_kind !== 'known' || !l.expires_on) return false;
  return l.expires_on <= manilaDay(now + USE_FIRST_DAYS * 86_400_000);
}
