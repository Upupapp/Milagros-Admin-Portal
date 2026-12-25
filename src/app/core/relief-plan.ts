import { signal } from '@angular/core';
import { ApiError, describeError } from './api-client';
import { fmtDate, manilaDay } from './dates';
import { unitFor } from './relief-qty';
import { warehouseInUse } from './relief-warehouse-remove';
import type { ReliefApi, ReliefBarangayOption, ReliefSite } from './relief-api';
import {
  exactDecimalValid,
  readAllLots,
  type ItemSummary,
  type ReliefStockApi,
  type StockLot,
  type WarehouseSummary,
} from './relief-stock-api';

/**
 * Relief stage C (owner's decisions, 21 Dec 2026): an operation's distribution plan, one row per barangay and item:
 * which warehouse the goods come from, how many, and the hand-out days. A plan reserves nothing (stock is held for a
 * family on hand-out day); it is checked against the stock free to give when it is saved, here first and then by the
 * server (409 RELIEF_SITE_SHORT).
 */
export interface PlanRow {
  id: string;
  barangay_id: string;
  warehouse_id: string;
  item_id: string;
  planned_quantity: string;
  /** Manila days (yyyy-mm-dd), '' when not set. */
  from: string;
  to: string;
}
/** The server takes at most 61 sites: one per barangay of Milagros. */
export const PLAN_MAX_ROWS = 61;

export const planKey = (warehouse: string, item: string) => warehouse + '|' + item;
/** A plan has a barangay's item once, so a hand-out belongs to a row by its barangay and item. */
export const siteKey = (r: Pick<PlanRow, 'barangay_id' | 'item_id'>) => r.barangay_id + '|' + r.item_id;
/** What a running operation has done so far, in the item's smallest unit. */
export interface PlanSoFar {
  /** What already left the warehouse, by row. */
  out: ReadonlyMap<string, bigint>;
  /** Packs on hold for a family, by `siteKey`: still to hand out, but off the stock free to give already. */
  held: ReadonlyMap<string, bigint>;
  /** The same packs by row: such a row stays with its barangay and item, like one whose packs left. */
  holds: ReadonlyMap<string, bigint>;
}
export const NOTHING_YET: PlanSoFar = { out: new Map(), held: new Map(), holds: new Map() };

/** A decimal string as whole units of 10^-precision; null when it is not a plain decimal within the precision. */
export function toUnits(v: string | null | undefined, precision: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > precision && /[^0]/.test(frac.slice(precision))) return null;
  return BigInt(m[1]!) * 10n ** BigInt(precision) + BigInt(frac.slice(0, precision).padEnd(precision, '0') || '0');
}
export function fromUnits(n: bigint, precision: number): string {
  const s = (n < 0n ? -n : n).toString().padStart(precision + 1, '0'),
    out = precision ? s.slice(0, -precision) + '.' + s.slice(-precision) : s;
  return (n < 0n ? '-' : '') + out;
}

/**
 * What a batch can give now, as the server's plan check counts it: counted, in the item's unit, with an expiry that is
 * known and not past (Manila) or not applicable. `available` is already on hand less what is held (and anything the server keeps back).
 */
export function batchGiveable(l: StockLot, item: Pick<ItemSummary, 'unit_code' | 'precision'> | undefined, now = Date.now()): bigint {
  if (l.opening.state !== 'declared' || l.balance.available === null) return 0n;
  if (item && l.unit.unit_code !== item.unit_code) return 0n;
  if (l.expiry_kind === 'unknown') return 0n;
  if (l.expiry_kind === 'known' && (!l.expires_on || l.expires_on < manilaDay(now))) return 0n;
  return toUnits(l.balance.available, item?.precision ?? l.unit.precision) ?? 0n;
}

export interface PlanLook {
  barangays: readonly ReliefBarangayOption[];
  warehouses: readonly WarehouseSummary[];
  items: readonly ItemSummary[];
  /** Every warehouse the server shows this person, removed ones too; not given while it isn't read. */
  known?: ReadonlySet<string>;
}
/**
 * A saved row from a warehouse that isn't assigned to this person (25 Dec 2026): the server doesn't name it to them, so the
 * row can't be checked or changed here and goes back as it is. A removed warehouse is named, so it is told apart.
 */
export const notAssigned = (r: Pick<PlanRow, 'warehouse_id'>, known: ReadonlySet<string> | undefined): boolean =>
  !!r.warehouse_id && !!known && !known.has(r.warehouse_id);
const named = (list: readonly { id: string; name: string }[], id: unknown, fallback: string) =>
  list.find((x) => x.id === id)?.name ?? fallback;

/** What a row still needs of the free stock: what is planned less what already left the warehouse or is on hold there. */
export function stillToGive(r: PlanRow, precision: number, soFar: PlanSoFar): bigint {
  const left = (toUnits(r.planned_quantity, precision) ?? 0n) - (soFar.out.get(r.id) ?? 0n) - (soFar.held.get(siteKey(r)) ?? 0n);
  return left > 0n ? left : 0n;
}

/**
 * The first thing stopping the plan, in plain words; '' when it can be saved. `giveable` null: stock not read. `soFar`, for
 * an operation that is running: what already left the warehouse or is on hold (it needs no free stock any more).
 */
export function planProblem(
  rows: readonly PlanRow[],
  giveable: ReadonlyMap<string, bigint> | null,
  look: PlanLook,
  soFar: PlanSoFar = NOTHING_YET,
): string {
  if (rows.length > PLAN_MAX_ROWS) return `A plan has at most ${PLAN_MAX_ROWS} rows, one per barangay and item.`;
  const seen = new Set<string>(),
    totals = new Map<string, bigint>();
  for (const [i, r] of rows.entries()) {
    if (!r.barangay_id) return `Row ${i + 1}: choose the barangay.`;
    const b = named(look.barangays, r.barangay_id, 'A barangay');
    const item = look.items.find((x) => x.id === r.item_id);
    if (notAssigned(r, look.known)) {
      // Not theirs to check, but the server takes a barangay's item once, whichever warehouse gives it.
      const own = siteKey(r);
      if (seen.has(own)) return `${b} has ${item?.name ?? 'an item'} twice. Keep one row for it.`;
      seen.add(own);
      continue;
    }
    // Remove warehouse (22 Dec 2026): a row still naming a removed warehouse (one the list no longer has) is chosen again.
    if (!r.warehouse_id || (look.warehouses.length && !look.warehouses.some((w) => w.id === r.warehouse_id)))
      return `${b}: choose the warehouse the goods come from.`;
    if (!r.item_id) return `${b}: choose what is handed out.`;
    if (!item)
      return !giveable
        ? 'Reading the stock free to give…'
        : soFar.out.has(r.id)
          ? `${b}: its item is out of use now. Put it back in use in Inventory, then change the plan.`
          : `${b}: its item is out of use now. Choose another one, or remove the row.`;
    const q = r.planned_quantity.trim();
    if (!exactDecimalValid(q, item.precision))
      return `${b}: enter how many ${unitFor(2, item.unit_code)} to hand out, more than zero${item.precision ? `, up to ${item.precision} decimal places` : ', a whole number'}.`;
    if (r.from && r.to && r.to < r.from) return `${b}: the last hand-out day is before the first.`;
    const pair = siteKey(r);
    if (seen.has(pair)) return `${b} has ${item.name} twice. Keep one row for it.`;
    seen.add(pair);
    const k = planKey(r.warehouse_id, r.item_id);
    totals.set(k, (totals.get(k) ?? 0n) + stillToGive(r, item.precision, soFar));
  }
  if (!giveable) return rows.length ? 'Reading the stock free to give…' : '';
  for (const [k, total] of totals) {
    const [w, i] = k.split('|') as [string, string],
      item = look.items.find((x) => x.id === i)!,
      free = giveable.get(k) ?? 0n;
    if (total > free)
      return `${named(look.warehouses, w, 'The warehouse')} has ${fromUnits(free, item.precision)} ${unitFor(fromUnits(free, item.precision), item.unit_code)} of ${item.name} free to give, and the plan ${soFar.out.size || soFar.held.size ? 'still needs' : 'asks for'} ${fromUnits(total, item.precision)}. Lower the quantities or choose another warehouse.`;
  }
  return '';
}

const dayStart = (d: string) => new Date(d + 'T00:00:00+08:00').toISOString(),
  dayEnd = (d: string) => new Date(d + 'T23:59:00+08:00').toISOString();
export function toSites(rows: readonly PlanRow[]): ReliefSite[] {
  return rows.map((r) => ({
    id: r.id,
    barangay_id: r.barangay_id,
    warehouse_id: r.warehouse_id,
    item_id: r.item_id,
    planned_quantity: r.planned_quantity.trim(),
    starts_at: r.from ? dayStart(r.from) : null,
    ends_at: r.to ? dayEnd(r.to) : null,
  }));
}
export function fromSites(sites: readonly ReliefSite[] | null | undefined): PlanRow[] {
  return (sites ?? []).map((s) => ({
    id: s.id,
    barangay_id: s.barangay_id,
    warehouse_id: s.warehouse_id,
    item_id: s.item_id,
    planned_quantity: s.planned_quantity,
    from: s.starts_at ? manilaDay(s.starts_at) : '',
    to: s.ends_at ? manilaDay(s.ends_at) : '',
  }));
}

/** F3 (25 Dec 2026): the days a barangay's goods are handed out, in words; '' when the plan has none. */
export function siteDays(s: Pick<ReliefSite, 'starts_at' | 'ends_at'>): string {
  const from = s.starts_at ? fmtDate(s.starts_at) : '',
    to = s.ends_at ? fmtDate(s.ends_at) : '';
  if (from && to) return from === to ? `Hand out on ${from}` : `Hand out ${from} to ${to}`;
  return from ? `Hand out from ${from}` : to ? `Hand out until ${to}` : '';
}

/** The server's plan codes in plain words, naming the warehouse and item it can; null for any other error. */
export function planError(e: unknown, look: PlanLook): string | null {
  if (!(e instanceof ApiError)) return null;
  const d = (e.details && typeof e.details === 'object' ? e.details : {}) as Record<string, unknown>;
  switch (e.code) {
    case 'RELIEF_SITE_SHORT': {
      const item = look.items.find((x) => x.id === d['item_id']);
      return `${named(look.warehouses, d['warehouse_id'], 'A warehouse')} has only ${String(d['giveable'] ?? 'less')} ${unitFor(d['giveable'] as string | number | undefined, item?.unit_code)} of ${item?.name ?? 'that item'} free to give, and the plan asks for ${String(d['planned'] ?? 'more')}. Lower the quantities or choose another warehouse.`.replace(
        /\s+/g,
        ' ',
      );
    }
    case 'RELIEF_SITE_WAREHOUSE':
      return d['reason'] === 'INACTIVE'
        ? 'A warehouse in the plan was removed. Choose another warehouse.'
        : d['reason'] === 'OTHER_OFFICE'
          ? 'A warehouse in the plan belongs to another office. Choose one of this operation’s office.'
          : 'A warehouse in the plan could not be found. Choose another one.';
    case 'RELIEF_SITE_ITEM':
      return d['reason'] === 'INACTIVE'
        ? 'An item in the plan is archived. Choose an item in use.'
        : d['reason'] === 'OTHER_OFFICE'
          ? 'An item in the plan belongs to another office. Choose one of this operation’s office.'
          : 'An item in the plan could not be found. Choose another one.';
    case 'RELIEF_SITE_BARANGAY':
      return d['reason'] === 'NOT_SERVED'
        ? 'A barangay in the plan is not one this operation serves.'
        : 'A barangay in the plan could not be found. Choose another one.';
    case 'RELIEF_OPERATION_NOT_DRAFT':
      return 'This operation has already started, so it is no longer a draft. Open it from Operations.';
    case 'RELIEF_OPERATION_DRAFT':
      return 'This operation is still a draft. Start it before a program gives relief in it.';
  }
  return null;
}

/**
 * The office's warehouses and items, the barangays, and the stock free to give in each warehouse, read once for the
 * plan. Every warehouse of the office is read (an office has a few), so the check never waits on a later read.
 */
export class PlanStock {
  readonly warehouses = signal<WarehouseSummary[]>([]);
  readonly items = signal<ItemSummary[]>([]);
  readonly barangays = signal<ReliefBarangayOption[]>([]);
  /** Free to give per warehouse and item (planKey); null until read. */
  readonly giveable = signal<Map<string, bigint> | null>(null);
  readonly error = signal('');
  readonly loading = signal(false);
  /** This person has no warehouse assigned, so none can be planned from. */
  readonly unassigned = signal(false);
  private readonly known = signal<ReadonlySet<string> | undefined>(undefined);
  private office = '';
  constructor(
    private readonly stock: ReliefStockApi,
    private readonly relief: ReliefApi,
  ) {}
  look(): PlanLook {
    return { barangays: this.barangays(), warehouses: this.warehouses(), items: this.items(), known: this.known() };
  }
  async load(office: string, force = false) {
    if (!office || (!force && office === this.office && (this.loading() || this.giveable()))) return;
    this.office = office;
    this.loading.set(true);
    this.error.set('');
    this.giveable.set(null);
    try {
      const [ctx, barangays] = await Promise.all([
        this.stock.context(),
        this.barangays().length ? this.barangays() : this.relief.barangays(),
      ]);
      if (office !== this.office) return;
      if (!ctx) throw new ApiError(503, 'RELIEF_EXECUTION_NOT_AVAILABLE', 'Stock recording is not available yet.');
      // Remove warehouse (22 Dec 2026): a plan takes nothing from a removed warehouse, so it is not offered.
      const warehouses = ctx.warehouses.filter((w) => w.office_id === office && warehouseInUse(w)),
        items = ctx.items.filter((i) => i.office_id === office && i.active);
      this.barangays.set([...barangays].sort((a, b) => a.name.localeCompare(b.name)));
      this.warehouses.set(warehouses);
      this.items.set(items);
      this.known.set(new Set(ctx.warehouses.map((w) => w.id)));
      this.unassigned.set(!!ctx.unassigned);
      const free = new Map<string, bigint>();
      for (const w of warehouses) {
        for (const l of await readAllLots(this.stock, w.id)) {
          const k = planKey(w.id, l.item.id);
          free.set(
            k,
            (free.get(k) ?? 0n) +
              batchGiveable(
                l,
                items.find((i) => i.id === l.item.id),
              ),
          );
        }
      }
      if (office === this.office) this.giveable.set(free);
    } catch (e) {
      if (office === this.office) this.error.set('The stock free to give could not be read. ' + describeError(e));
    } finally {
      if (office === this.office) this.loading.set(false);
    }
  }
}
