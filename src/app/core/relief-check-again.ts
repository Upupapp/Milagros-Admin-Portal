import { ApiError } from './api-client';
import { fmtDate } from './dates';
import type { ReliefApi } from './relief-api';
import { warehouseInUse } from './relief-warehouse-remove';

/**
 * N3 (25 Dec 2026): every item and warehouse has a "Check again by", filled in a year ahead when it is made. Once it has
 * passed, the server approves and hands out nothing with that item, and hands out nothing from that warehouse. Staff only
 * found out at the hand-out table. Upkeep now lists what is due, and the record's own form can say "Still right today" early.
 */
const DAY = 86_400_000;
/** How long before the day it is said. */
export const CHECK_AGAIN_DAYS = 60;
/** At most this many records are read (one read each), the warehouses first. */
export const CHECK_AGAIN_MAX = 100;

export interface CheckAgain {
  kind: 'item' | 'warehouse';
  id: string;
  name: string;
  /** Where a warehouse is; null for an item, which is the same in every warehouse. */
  barangay_id: string | null;
  expires_at: string;
}

/** Whether the day has passed, comes within 60 days, or neither. */
export function checkAgainState(expires_at: string, now = Date.now()): 'past' | 'soon' | '' {
  const at = Date.parse(expires_at);
  return at <= now ? 'past' : at <= now + CHECK_AGAIN_DAYS * DAY ? 'soon' : '';
}
/**
 * An operation is checked again when it closes: it is started with that day. The server approves and saves nothing once that
 * day has passed, so a closing date that is moved later takes it along. Without this an operation that was extended stopped
 * approving on its first closing date, and a draft whose dates were moved could not be started (25 Dec 2026).
 */
export const checkedUntilItCloses = <P extends { expires_at: string }>(p: P, closes_at: string): P =>
  Date.parse(p.expires_at) < Date.parse(closes_at) ? { ...p, expires_at: closes_at } : p;
/** What stops once the day has passed. */
export const checkAgainStops = (kind: CheckAgain['kind']) =>
  kind === 'item' ? 'it can’t be approved or handed out' : 'nothing can be handed out from it';
/** What is due about a record, on Upkeep's list. */
export function checkAgainWords(r: Pick<CheckAgain, 'kind' | 'expires_at'>, now = Date.now()): string {
  return checkAgainState(r.expires_at, now) === 'past'
    ? 'Past its “Check again by” day, so ' + checkAgainStops(r.kind)
    : 'Check it again by ' + fmtDate(r.expires_at) + '; after that, ' + checkAgainStops(r.kind);
}

/** The items and warehouses in use that are due. The lists don't carry the day, so each record is read, four at a time. */
export async function readCheckAgain(api: Pick<ReliefApi, 'context' | 'item' | 'warehouse'>, now: number, signal?: AbortSignal) {
  const inv = (await api.context(signal)).inventory;
  if (!inv) throw new ApiError(503, 'RELIEF_EXECUTION_NOT_AVAILABLE', 'Stock recording is not available yet.');
  const all = [
      ...inv.warehouses.filter(warehouseInUse).map((w) => ({ kind: 'warehouse' as const, id: w.id })),
      ...inv.items.filter((i) => i.active).map((i) => ({ kind: 'item' as const, id: i.id })),
    ],
    want = all.slice(0, CHECK_AGAIN_MAX),
    due: CheckAgain[] = [];
  let unread = 0;
  const read = async ({ kind, id }: { kind: CheckAgain['kind']; id: string }) => {
    try {
      const r = kind === 'item' ? await api.item(id, signal) : await api.warehouse(id, signal),
        expires_at = r.provenance.expires_at;
      if (checkAgainState(expires_at, now))
        due.push({ kind, id, name: r.name, barangay_id: 'barangay_id' in r ? r.barangay_id : null, expires_at });
    } catch {
      unread++;
    }
  };
  for (let i = 0; i < want.length; i += 4) await Promise.all(want.slice(i, i + 4).map(read));
  return { due, unread, over: all.length - want.length };
}
