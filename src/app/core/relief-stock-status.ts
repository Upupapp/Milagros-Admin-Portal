import { manilaDay } from './dates';
import type { StockLot } from './relief-stock-api';

/**
 * One status for a batch's stock, as the redesign brief lists them (Ella, 21 Dec 2026): Available (read "In stock" since
 * 22 Dec, so it is not mistaken for the Free to give figure), Low, Out, Not counted,
 * Set aside, Expired; the last two read as Inventory's Status filter names them (master table, 22 Dec 2026). Available =
 * On hand − Reserved − Set aside, as the server counts it.
 *
 * Order matters: a batch never counted is Uncounted (never "Out", since nobody knows it holds nothing); an expired batch
 * is Expired whatever it holds; then nothing left to give is Out, or Quarantined when goods are there but set aside.
 */
export type StockStatus = 'available' | 'low' | 'out' | 'uncounted' | 'quarantined' | 'expired';

export const STOCK_STATUS: Record<StockStatus, { label: string; tone: string; title: string }> = {
  available: { label: 'In stock', tone: 'tone-green', title: 'Goods are ready to give, above the low-stock level.' },
  low: { label: 'Low', tone: 'tone-gold', title: 'At or below the low-stock level. Receive more soon.' },
  out: { label: 'Out', tone: 'tone-rose', title: 'Nothing left to give from this batch.' },
  uncounted: { label: 'Not counted', tone: 'tone-slate', title: 'Not counted yet. Count it before giving from it.' },
  quarantined: { label: 'Set aside', tone: 'tone-purple', title: 'Goods are here but set aside, so none can be given.' },
  expired: { label: 'Expired', tone: 'tone-rose', title: 'Past its expiry date. Do not give from this batch.' },
};

const zero = (d: string | null) => d !== null && Number(d) === 0;
const more = (d: string | null) => d !== null && Number(d) > 0;

export function stockStatus(
  l: Pick<StockLot, 'balance' | 'opening' | 'expiry_kind' | 'expires_on'>,
  now: number = Date.now(),
): StockStatus {
  const b = l.balance;
  if (l.opening.state === 'unknown' || b.on_hand === null || b.available === null) return 'uncounted';
  if (l.expiry_kind === 'known' && l.expires_on && l.expires_on < manilaDay(now)) return 'expired';
  if (zero(b.available)) return more(b.quarantined) ? 'quarantined' : 'out';
  return b.low_stock === true ? 'low' : 'available';
}
