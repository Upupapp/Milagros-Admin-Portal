import { signal } from '@angular/core';
import { fmtDate, manilaDay } from './dates';
import { fromUnits, toUnits } from './relief-plan';
import { plainQty, unitFor } from './relief-qty';
import type { ItemSummary, LedgerEntry, ReliefStockApi, StockLot, WarehouseSummary } from './relief-stock-api';
import { stockStatus, useFirst, type StockStatus } from './relief-stock-status';
import type { StockQuery } from './relief-stock-table';
import { lotHoldsStock, warehouseInUse } from './relief-warehouse-remove';
import { textHas } from './text-match';

/**
 * Inventory as a plain stock tally (Ella, 22 Dec 2026: "just a plain stock inventory that tallies supplies and monitors
 * what are handed out, where it is located"): one row per item per warehouse, its batches summed. What came in and what
 * was handed out are worked out from the stock record (the ledger), so Received − Handed out, with any move or count
 * correction named under it, always comes to In stock; a figure that does not add up is never shown.
 */
export interface ItemRow {
  kind: 'item';
  /** item|warehouse|unit|precision: a batch counted in another unit (the item's unit changed) gets its own row. */
  key: string;
  item: ItemSummary;
  warehouse: WarehouseSummary;
  lots: StockLot[];
  unit: string;
  precision: number;
  status: StockStatus;
  /** On hand now, every counted batch summed (in the unit's smallest step); null when no batch is counted yet. */
  inStock: bigint | null;
  /** Kept for families approved for a hand-out (the server's reserved figure). */
  held: bigint;
  /** The earliest known expiry among its batches with stock, or "No expiry" / "Not known"; "—" when it holds nothing. */
  expires: string;
}
export type TallyRow = ItemRow | { kind: 'empty'; key: string; warehouse: WarehouseSummary };

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
const atoms = (v: string | null | undefined, p: number) => (v === null || v === undefined ? null : toUnits(v, p));
const counted = (l: StockLot) => stockStatus(l) !== 'uncounted';
const holds = (l: StockLot) => (atoms(l.balance.on_hand, l.unit.precision) ?? 0n) > 0n;

/**
 * One status for an item in a warehouse, in the words Inventory's batches used: Not counted when no batch is counted;
 * Expired when any stock still there is past its date (it must not be given); Out when nothing is free to give; Low when
 * every batch that has something to give is at or below the item's low-stock level (the server's flag, so the Overview
 * counts the same rows); otherwise In stock.
 */
export function groupStatus(lots: readonly StockLot[], now = Date.now()): StockStatus {
  const live = lots.filter(counted);
  if (!live.length) return 'uncounted';
  if (live.some((l) => holds(l) && stockStatus(l, now) === 'expired')) return 'expired';
  const giving = live.filter((l) => stockStatus(l, now) !== 'expired' && (atoms(l.balance.available, l.unit.precision) ?? 0n) > 0n);
  if (!giving.length) return 'out';
  return giving.every((l) => l.balance.low_stock === true) ? 'low' : 'available';
}

/** The earliest known expiry among the batches that hold stock (or are not counted yet), else what is known about it. */
export function groupExpiry(lots: readonly StockLot[]): string {
  const live = lots.filter((l) => holds(l) || !counted(l));
  if (!live.length) return '—';
  const known = live
    .filter((l) => l.expiry_kind === 'known' && l.expires_on)
    .map((l) => l.expires_on!)
    .sort()[0];
  if (known) return fmtDate(known + 'T00:00:00+08:00');
  return live.some((l) => l.expiry_kind !== 'not_applicable') ? 'Not known' : 'No expiry';
}

/**
 * The tally's rows: each item in each warehouse, by item then warehouse, and one "Nothing here yet" row (last) for a
 * warehouse in use that has no batch. A removed warehouse (Remove warehouse, 22 Dec 2026) shows only the items it still
 * holds: stock is never hidden.
 */
export function tallyRows(warehouses: readonly WarehouseSummary[], lots: readonly StockLot[], now = Date.now()): TallyRow[] {
  const removed = new Set(warehouses.filter((w) => !warehouseInUse(w)).map((w) => w.id));
  const groups = new Map<string, StockLot[]>();
  for (const l of lots) {
    const key = [l.item.id, l.warehouse.id, l.unit.unit_code, l.unit.precision].join('|');
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const rows: TallyRow[] = [];
  for (const [key, group] of groups) {
    const first = group[0]!,
      p = first.unit.precision;
    if (removed.has(first.warehouse.id) && !group.some(lotHoldsStock)) continue;
    const live = group.filter(counted);
    rows.push({
      kind: 'item',
      key,
      item: first.item,
      warehouse: warehouses.find((w) => w.id === first.warehouse.id) ?? first.warehouse,
      lots: group,
      unit: first.unit.unit_code,
      precision: p,
      status: groupStatus(group, now),
      inStock: live.length ? live.reduce((s, l) => s + (atoms(l.balance.on_hand, p) ?? 0n), 0n) : null,
      held: group.reduce((s, l) => s + (atoms(l.balance.reserved, p) ?? 0n), 0n),
      expires: groupExpiry(group),
    });
  }
  rows.sort(
    (a, b) =>
      byName((a as ItemRow).item.name, (b as ItemRow).item.name) ||
      byName(a.warehouse.name, b.warehouse.name) ||
      a.key.localeCompare(b.key),
  );
  for (const w of [...warehouses].sort((a, b) => byName(a.name, b.name)))
    if (!removed.has(w.id) && !lots.some((l) => l.warehouse.id === w.id)) rows.push({ kind: 'empty', key: 'empty:' + w.id, warehouse: w });
  return rows;
}

/**
 * Whether a row stays under Inventory's filters. Search looks in the item, the warehouse and its barangay; a Status
 * keeps the rows with that status and hides "Nothing here yet".
 */
export function matchesTally(row: TallyRow, f: StockQuery, barangay: (id: string) => string = () => '', now = Date.now()): boolean {
  if (f.warehouse && row.warehouse.id !== f.warehouse) return false;
  if (f.status === 'use_first') {
    if (row.kind !== 'item' || !row.lots.some((l) => useFirst(l, now))) return false;
  } else if (f.status !== 'all' && (row.kind !== 'item' || row.status !== f.status)) return false;
  if (!f.q.trim()) return true;
  const words = [row.warehouse.name, barangay(row.warehouse.barangay_id)];
  if (row.kind === 'item') words.push(row.item.name);
  return words.some((w) => textHas(w, f.q));
}

/** The warehouses in use that hold something: what Inventory's heading counts ("2 items in 3 warehouses"). */
export function warehousesHolding(rows: readonly TallyRow[]): number {
  return new Set(
    rows
      .filter((r): r is ItemRow => r.kind === 'item' && warehouseInUse(r.warehouse) && r.lots.some(lotHoldsStock))
      .map((r) => r.warehouse.id),
  ).size;
}

/** What the stock record says came in and went out of one row, in the unit's smallest step. */
export interface Tally {
  /** Deliveries received and starting counts. */
  received: bigint;
  /** Handed out to families (hand-out releases). */
  handedOut: bigint;
  movedIn: bigint;
  movedOut: bigint;
  /** Count corrections, summed: below zero when counts came out lower. */
  corrected: bigint;
  /** Deliveries typed wrong and taken back by a count the same day: left out of Received and of the corrections. */
  undone: number;
}

/**
 * Sums a row's stock record by what changed on hand. Holds (and the server's keep-back) do not change on hand and are
 * left out; a transfer's empty new batch opens at zero. Null when an entry cannot be read exactly, or is of a kind that
 * changes on hand but is not known here: then nothing is shown rather than a wrong figure.
 *
 * A delivery taken back in full by a count correction in the same batch on the same day (a typing mistake, fixed) is
 * left out of both Received and the corrections, so Received is not a figure that never came in. Both stay in the
 * item's history.
 */
export function tallyOf(entries: readonly LedgerEntry[], lots: ReadonlySet<string>, precision: number): Tally | null {
  const t: Tally = { received: 0n, handedOut: 0n, movedIn: 0n, movedOut: 0n, corrected: 0n, undone: 0 };
  const seen = new Set<string>(),
    moves: { e: LedgerEntry; d: bigint }[] = [];
  for (const e of entries) {
    if (!lots.has(e.lot_id) || seen.has(e.movement_id)) continue;
    seen.add(e.movement_id);
    const before = atoms(e.before.on_hand ?? '0', precision),
      after = atoms(e.after.on_hand, precision);
    if (before === null || after === null) return null;
    moves.push({ e, d: after - before });
  }
  const fixed = typingMistakes(moves);
  t.undone = fixed.size / 2;
  for (const { e, d } of moves) {
    if (fixed.has(e.movement_id)) continue;
    if (e.kind === 'stock_opening' || e.kind === 'stock_receive') t.received += d;
    else if (e.kind === 'stock_release') t.handedOut -= d;
    else if (e.kind === 'stock_transfer_in') t.movedIn += d;
    else if (e.kind === 'stock_transfer_out') t.movedOut -= d;
    else if (e.kind === 'stock_adjustment') t.corrected += d;
    else if (d !== 0n) return null;
  }
  return t;
}

/** The movement ids of each delivery and the same-day count correction in its batch that takes it back in full. */
function typingMistakes(moves: readonly { e: LedgerEntry; d: bigint }[]): Set<string> {
  const out = new Set<string>(),
    at = (e: LedgerEntry) => Date.parse(e.recorded_at);
  for (const fix of moves) {
    if (fix.e.kind !== 'stock_adjustment' || fix.d >= 0n) continue;
    const day = manilaDay(fix.e.recorded_at);
    const wrong = moves.find(
      (m) =>
        m.e.kind === 'stock_receive' &&
        m.d === -fix.d &&
        m.e.lot_id === fix.e.lot_id &&
        !out.has(m.e.movement_id) &&
        manilaDay(m.e.recorded_at) === day &&
        at(m.e) <= at(fix.e),
    );
    if (wrong) out.add(wrong.e.movement_id).add(fix.e.movement_id);
  }
  return out;
}

/** Received − Handed out + moved in − moved out ± count corrections = In stock. */
export function tallyAddsUp(t: Tally, inStock: bigint): boolean {
  return t.received - t.handedOut + t.movedIn - t.movedOut + t.corrected === inStock;
}

/** An amount for people: "1,250", "2.5"; never rounded. */
export function countText(n: bigint, precision: number): string {
  const text = plainQty(fromUnits(n < 0n ? -n : n, precision)),
    [whole, part] = text.split('.');
  return (n < 0n ? '−' : '') + whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? '.' + part : '');
}

/**
 * The small lines under In stock that make the tally add up when Received − Handed out is not In stock: "3 moved out",
 * "2 fewer after a count". Nothing when it already adds up without them, except a note of a delivery typed wrong and
 * undone the same day ("1 wrong delivery undone"), which Received leaves out.
 */
export function tallyLines(t: Tally, precision: number): string[] {
  const n = (v: bigint) => countText(v, precision),
    out: string[] = [];
  if (t.movedIn > 0n) out.push(n(t.movedIn) + ' moved in');
  if (t.movedOut > 0n) out.push(n(t.movedOut) + ' moved out');
  if (t.corrected < 0n) out.push(n(-t.corrected) + ' fewer after a count');
  if (t.corrected > 0n) out.push(n(t.corrected) + ' more after a count');
  if (t.undone > 0) out.push(t.undone + (t.undone === 1 ? ' wrong delivery undone' : ' wrong deliveries undone'));
  return out;
}

/** "20 held for hand-out", or '' when nothing is held. */
export function heldLine(row: Pick<ItemRow, 'held' | 'precision'>): string {
  return row.held > 0n ? countText(row.held, row.precision) + ' held for hand-out' : '';
}

/** One item over the warehouses that have it, for its card on Inventory's Items page (28 Dec 2026). */
export interface ItemStock {
  /** "1,250 packs"; "10 packs, 3 kg" when older batches are in a unit the item no longer uses; "Not counted yet". */
  total: string;
  /** The same rows as Inventory's table: one per warehouse, with its own status. */
  places: { key: string; id: string; name: string; amount: string; held: string; status: StockStatus }[];
}
/** What the tally's rows say of one item; null when no warehouse has a batch of it. */
export function itemStock(rows: readonly TallyRow[], itemId: string): ItemStock | null {
  const mine = rows.filter((r): r is ItemRow => r.kind === 'item' && r.item.id === itemId);
  if (!mine.length) return null;
  const amount = (n: bigint, unit: string, precision: number) => countText(n, precision) + ' ' + unitFor(fromUnits(n, precision), unit);
  const sums = new Map<string, { n: bigint; unit: string; precision: number }>();
  for (const r of mine) {
    if (r.inStock === null) continue;
    const key = r.unit + '|' + r.precision;
    sums.set(key, { n: (sums.get(key)?.n ?? 0n) + r.inStock, unit: r.unit, precision: r.precision });
  }
  return {
    total: [...sums.values()].map((s) => amount(s.n, s.unit, s.precision)).join(', ') || 'Not counted yet',
    places: mine.map((r) => ({
      key: r.key,
      id: r.warehouse.id,
      name: r.warehouse.name,
      amount: r.inStock === null ? '' : amount(r.inStock, r.unit, r.precision),
      held: heldLine(r),
      status: r.status,
    })),
  };
}

/** At most this many pages (50 entries each) of one row's stock record are read; a longer record is not counted. */
export const LEDGER_PAGES = 40;

/** A stock record with more entries than {@link LEDGER_PAGES} hold: reading it again gives the same answer. */
export class LedgerTooLong extends Error {}

/** A stock record as far as it was read, oldest entry first. `next` is where to read on; null at its end. */
export interface LedgerRead {
  entries: LedgerEntry[];
  next: string | null;
}

/**
 * One item's stock record in one warehouse (all its batches, or the one given), read on from the start or from where the last
 * reading stopped, {@link LEDGER_PAGES} pages at most. The server lists the oldest first, so the newest are on the last page.
 */
export async function readLedgerFrom(
  api: Pick<ReliefStockApi, 'ledger'>,
  item: string,
  warehouse: string,
  lot?: string,
  from?: string,
  signal?: AbortSignal,
): Promise<LedgerRead> {
  const entries: LedgerEntry[] = [];
  let cursor = from;
  for (let page = 0; page < LEDGER_PAGES; page++) {
    const r = await api.ledger(item, warehouse, lot, cursor, signal);
    entries.push(...r.items);
    if (!r.next_cursor) return { entries, next: null };
    cursor = r.next_cursor;
  }
  return { entries, next: cursor ?? null };
}

/** The whole stock record, for a sum or a check that needs its end: {@link LedgerTooLong} when it is longer than one reading. */
export async function readLedger(
  api: Pick<ReliefStockApi, 'ledger'>,
  item: string,
  warehouse: string,
  signal?: AbortSignal,
  lot?: string,
): Promise<LedgerEntry[]> {
  const r = await readLedgerFrom(api, item, warehouse, lot, undefined, signal);
  if (r.next) throw new LedgerTooLong('The stock record is too long to count here.');
  return r.entries;
}

/** What changed a batch's on hand after a time, in the unit's smallest step ({@link movedSince}). */
export interface MovedSince {
  /** Left the batch: handed out, or moved to another warehouse. */
  out: bigint;
  /** Came into it: delivered, or moved in from another warehouse. */
  came: bigint;
  /** When the batch was counted again after that time; '' when it was not. */
  counted: string;
}

/**
 * What left and came into one batch after it was counted, for a count that is typed in later (25 Dec 2026: 200 packs
 * counted at 9:00 and typed at 10:00 put back the 15 handed out in between). It goes by when each thing happened, not when
 * it was saved: a hand-out typed late was already missing from the shelf. The count's time is a whole minute, and what
 * happened in that minute is taken as before it (so a correction of the same count is not a newer count). Holds change
 * nothing on hand. `now` is the batch read after its history: what left while the history was being read is in it, and is
 * counted too. Null when an entry can't be read exactly.
 */
export function movedSince(entries: readonly LedgerEntry[], now: StockLot, at: string): MovedSince | null {
  const p = now.unit.precision,
    from = Date.parse(at) + 60_000,
    moved: MovedSince = { out: 0n, came: 0n, counted: '' },
    seen = new Set<string>(),
    add = (d: bigint) => {
      if (d < 0n) moved.out -= d;
      else moved.came += d;
    };
  let last: LedgerEntry | null = null;
  for (const e of entries) {
    if (e.lot_id !== now.lot_id || seen.has(e.movement_id)) continue;
    seen.add(e.movement_id);
    if (!last || e.lot_after_version > last.lot_after_version) last = e;
    const when = Date.parse(e.occurred_at),
      before = atoms(e.before.on_hand ?? '0', p),
      after = atoms(e.after.on_hand, p);
    if (before === null || after === null || !Number.isFinite(when)) return null;
    if (e.kind === 'stock_adjustment' || e.kind === 'stock_opening') {
      if (when >= from && (!moved.counted || when > Date.parse(moved.counted))) moved.counted = e.occurred_at;
    } else if (when >= from) add(after - before);
  }
  const held = atoms(now.balance.on_hand, p),
    known = last ? atoms(last.after.on_hand, p) : held;
  if (held === null || known === null) return null;
  add(held - known);
  return moved;
}

/**
 * Counts a row from its stock record: read every page, sum it, and check it adds up to the row's In stock. A record
 * read while stock was moving may not add up; it is read once more, then given up ("changed"), and the page is read
 * again to count it.
 */
export async function countRow(api: Pick<ReliefStockApi, 'ledger'>, row: ItemRow, signal?: AbortSignal): Promise<Tally | 'changed'> {
  const ids = new Set(row.lots.map((l) => l.lot_id));
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = tallyOf(await readLedger(api, row.item.id, row.warehouse.id, signal), ids, row.precision);
    if (t && tallyAddsUp(t, row.inStock ?? 0n)) return t;
  }
  return 'changed';
}

/** `long`: more entries than one reading takes ({@link LedgerTooLong}), so counting it again can't help; `failed`: it may. */
export type TallyState = { state: 'reading' } | { state: 'done'; tally: Tally } | { state: 'failed'; changed: boolean } | { state: 'long' };

/**
 * The tallies a page has counted, by row key, kept until the page reads its stock again (`clear`). Rows are counted
 * when asked for (`want`, the rows on screen), a few at a time.
 */
export class TallyBook {
  readonly states = signal<ReadonlyMap<string, TallyState>>(new Map());
  private run = 0;
  private active = 0;
  private queue: ItemRow[] = [];
  private controller = new AbortController();
  constructor(
    private readonly stock: Pick<ReliefStockApi, 'ledger'>,
    private readonly limit = 3,
  ) {}
  clear() {
    this.run++;
    this.controller.abort();
    this.controller = new AbortController();
    this.queue = [];
    this.active = 0;
    this.states.set(new Map());
  }
  /** Starts counting the rows not counted yet (a row never counted, with no batch counted, needs no record). */
  want(rows: readonly TallyRow[]) {
    const fresh = rows.filter((r): r is ItemRow => r.kind === 'item' && r.inStock !== null && !this.states().has(r.key));
    if (!fresh.length) return;
    this.mark(fresh.map((r) => [r.key, { state: 'reading' }]));
    this.queue.push(...fresh);
    this.pump();
  }
  /** Counts one row again (Try again after a failed read). */
  retry(row: ItemRow) {
    if (this.states().get(row.key)?.state === 'reading') return;
    this.mark([[row.key, { state: 'reading' }]]);
    this.queue.push(row);
    this.pump();
  }
  private mark(changes: [string, TallyState][]) {
    const next = new Map(this.states());
    for (const [k, v] of changes) next.set(k, v);
    this.states.set(next);
  }
  private pump() {
    while (this.active < this.limit && this.queue.length) {
      const row = this.queue.shift()!,
        run = this.run;
      this.active++;
      void countRow(this.stock, row, this.controller.signal)
        .then(
          (t) =>
            run === this.run && this.mark([[row.key, t === 'changed' ? { state: 'failed', changed: true } : { state: 'done', tally: t }]]),
          (e) => {
            if (run !== this.run) return;
            this.mark([[row.key, e instanceof LedgerTooLong ? { state: 'long' } : { state: 'failed', changed: false }]]);
          },
        )
        .finally(() => {
          if (run !== this.run) return;
          this.active--;
          this.pump();
        });
    }
  }
}

/** One entry of what came in and went out, as the item-in-a-warehouse page lists it. */
export interface StockEvent {
  id: string;
  at: string;
  what: string;
  /** Who or where, the proof: "From DSWD · Ref. DR-1042", the hand-out's record, a correction's reason. */
  detail: string;
  /** The change in on hand, signed: "+100", "−5". */
  change: string;
  lot: string;
}

/**
 * The entries that changed what is on hand (deliveries, starting counts, hand-outs, moves, count corrections), newest
 * first. Holds are left out: they keep goods for a family but do not move them. A transfer names the other warehouse.
 */
export function stockEvents(
  entries: readonly LedgerEntry[],
  lots: ReadonlySet<string>,
  precision: number,
  warehouseName: (id: string) => string = () => '',
): StockEvent[] {
  const out: [string, StockEvent][] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (!lots.has(e.lot_id) || seen.has(e.movement_id)) continue;
    seen.add(e.movement_id);
    const before = atoms(e.before.on_hand ?? '0', precision) ?? 0n,
      after = atoms(e.after.on_hand, precision) ?? 0n,
      d = after - before;
    if (d === 0n) continue;
    const other = e.counterpart_warehouse_id ? warehouseName(e.counterpart_warehouse_id) : '';
    const what =
      e.kind === 'stock_opening'
        ? 'Starting count'
        : e.kind === 'stock_receive'
          ? 'Delivery received'
          : e.kind === 'stock_release'
            ? 'Handed out'
            : e.kind === 'stock_transfer_out'
              ? other
                ? 'Moved to ' + other
                : 'Moved to another warehouse'
              : e.kind === 'stock_transfer_in'
                ? other
                  ? 'Moved in from ' + other
                  : 'Moved in from another warehouse'
                : e.kind === 'stock_adjustment'
                  ? 'Count corrected'
                  : 'Other change';
    const proof =
      e.kind === 'stock_receive'
        ? [e.provider ? 'From ' + e.provider : e.source, e.reference ? 'Ref. ' + e.reference : '']
        : e.kind === 'stock_transfer_out' || e.kind === 'stock_transfer_in'
          ? [other ? '' : e.source, e.reference ? 'Ref. ' + e.reference : '', e.reason]
          : e.kind === 'stock_adjustment'
            ? [e.reason || e.source]
            : [e.source];
    out.push([
      e.occurred_at + '|' + e.recorded_at,
      {
        id: e.movement_id,
        at: e.occurred_at,
        what,
        detail: proof.filter(Boolean).join(' · '),
        change: (d > 0n ? '+' : '') + countText(d, precision),
        lot: e.lot_id,
      },
    ]);
  }
  return out.sort((a, b) => b[0].localeCompare(a[0])).map(([, e]) => e);
}
