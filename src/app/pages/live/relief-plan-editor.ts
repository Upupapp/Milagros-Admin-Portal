import { Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  NOTHING_YET,
  PLAN_MAX_ROWS,
  PlanStock,
  fromUnits,
  notAssigned,
  planKey,
  stillToGive,
  toUnits,
  type PlanRow,
  type PlanSoFar,
} from '../../core/relief-plan';
import { qtyUnit } from '../../core/relief-qty';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES } from './relief-kit';

/**
 * Relief stage C (21 Dec 2026), New operation step 2: the distribution plan, one row per barangay and item. Each row
 * shows the stock free to give in its warehouse now; a new row copies the warehouse and item above it, so a plan for
 * many barangays is quick to fill; "Free to give now" above the rows says what each warehouse can give and fills a row
 * with Use. The plan holds nothing: stock comes off when a family collects. Fields carry a
 * `name` attribute (`attr.name`: ngModel takes a bound `name` as its own input and leaves the element without one).
 */
@Component({
  selector: 'app-relief-plan-editor',
  // The page draws the card and its heading (a step of app-page-parts is named by its own h2).
  imports: [FormsModule, Icon],
  template: `
      <p class="rhint">For each barangay: the warehouse, the item, how many, and the hand-out dates.{{ keeps() }}{{ soFar().held.size ? ' What is on hold for families is set aside already, so “Still needed” leaves it out.' : '' }}</p>
      @if (stock().error()) {
        <div class="rnote bad" role="alert">
          <p>{{ stock().error() }}</p>
          <div class="racts"><button class="btn small" type="button" (click)="reload()">Try again</button></div>
        </div>
      } @else if (!stock().giveable()) {
        <p class="rhint" role="status">Reading the warehouses and the stock free to give…</p>
      } @else {
        @if (!stock().warehouses().length || !stock().items().length) {
          <p class="rnote warn" role="status">{{ none() }}</p>
        } @else {
          <!-- Ella (22 Dec 2026), "how can I know where the stock for an operation will come from": each warehouse in use
               with what it can give now, and how much of it this plan already uses. -->
          <div class="free">
            <h3>Free to give now</h3>
            <table class="ftable">
              <caption class="sr-only">Free to give now, by warehouse and item</caption>
              <thead>
                <tr>
                  <th scope="col">Warehouse</th>
                  <th scope="col">Item</th>
                  <th scope="col" class="num">Free now</th>
                  <th scope="col" class="num">{{ running() ? 'Still needed' : 'In this plan' }}</th>
                  <th scope="col"><span class="sr-only">Use in a row</span></th>
                </tr>
              </thead>
              <tbody>
                @for (w of freeNow(); track w.id) {
                  @for (l of w.lines; track l.key; let first = $first) {
                    <tr [class.over]="l.over">
                      @if (first) {
                        <th scope="row" class="wh" [attr.rowspan]="w.lines.length">{{ w.name }}</th>
                      }
                      <td>{{ l.item }}</td>
                      <td class="num" data-label="Free now">{{ q(l.free, l.unit) }}</td>
                      <td class="num" [attr.data-label]="running() ? 'Still needed' : 'In this plan'">{{ q(l.planned, l.unit) }}</td>
                      <td class="act">
                        <button class="btn small" type="button" [attr.aria-label]="'Use ' + w.name + ', ' + l.item + ' in a row'" [disabled]="disabled() || !canUse()" (click)="use(w.id, l.itemId)">Use</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <th scope="row" class="wh">{{ w.name }}</th>
                      <td class="none" colspan="4">Nothing free to give now</td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        }
        @if (rows().length) {
          <!-- Review at 1017 px (Ella, 22 Dec 2026): each barangay row is two lines, so the rows fit the card with no
               sideways scroll: barangay, warehouse, item, free now and quantity; then the hand-out dates and Remove. -->
          <div class="prows" role="list" aria-label="Where the goods come from, by barangay">
            <div class="phead" aria-hidden="true">
              <span>Barangay</span><span>From warehouse</span><span>Item</span><span>Free now</span><span>Quantity</span>
            </div>
            @for (r of rows(); track r.id; let i = $index) {
              <div class="prow" role="listitem">
                <select [attr.name]="'plan-b-' + i" [attr.aria-label]="'Barangay, row ' + (i + 1)" [disabled]="disabled() || stays(r) || elsewhere(r)" [ngModel]="r.barangay_id" (ngModelChange)="set(i, 'barangay_id', $event)">
                  <option value="">Choose</option>
                  @for (b of stock().barangays(); track b.id) {
                    <option [value]="b.id">{{ b.name }}</option>
                  }
                </select>
                <select [attr.name]="'plan-w-' + i" [attr.aria-label]="'Warehouse, row ' + (i + 1)" [attr.title]="elsewhere(r) ? 'A warehouse not assigned to you' : nameOf(stock().warehouses(), r.warehouse_id)" [disabled]="disabled() || elsewhere(r)" [ngModel]="r.warehouse_id" (ngModelChange)="set(i, 'warehouse_id', $event)">
                  @if (elsewhere(r)) {
                    <option [value]="r.warehouse_id">A warehouse not assigned to you</option>
                  }
                  <option value="">Choose</option>
                  @for (w of stock().warehouses(); track w.id) {
                    <option [value]="w.id">{{ w.name }}</option>
                  }
                </select>
                <select [attr.name]="'plan-i-' + i" [attr.aria-label]="'Item, row ' + (i + 1)" [attr.title]="nameOf(stock().items(), r.item_id)" [disabled]="disabled() || stays(r) || elsewhere(r)" [ngModel]="r.item_id" (ngModelChange)="set(i, 'item_id', $event)">
                  @if (elsewhere(r) && !nameOf(stock().items(), r.item_id)) {
                    <option [value]="r.item_id">An item from there</option>
                  }
                  <option value="">Choose</option>
                  @for (it of stock().items(); track it.id) {
                    <option [value]="it.id">{{ it.name }}</option>
                  }
                </select>
                <span class="num" data-label="Free now" [attr.aria-label]="'Free now, row ' + (i + 1) + ': ' + free(r)">{{ free(r) }}</span>
                <span class="qbox" data-label="Quantity"><input class="qty" [attr.name]="'plan-q-' + i" inputmode="decimal" maxlength="25" [attr.aria-label]="'Quantity, row ' + (i + 1)" [disabled]="disabled() || elsewhere(r)" [ngModel]="r.planned_quantity" (ngModelChange)="set(i, 'planned_quantity', $event)" /></span>
                <div class="pdates">
                  <label>Hand out from <input [attr.name]="'plan-f-' + i" type="date" [attr.aria-label]="'Hand out from, row ' + (i + 1)" [disabled]="disabled() || elsewhere(r)" [ngModel]="r.from" (ngModelChange)="set(i, 'from', $event)" /></label>
                  <label>to <input [attr.name]="'plan-t-' + i" type="date" [attr.aria-label]="'Hand out to, row ' + (i + 1)" [disabled]="disabled() || elsewhere(r)" [ngModel]="r.to" (ngModelChange)="set(i, 'to', $event)" /></label>
                  <span class="sp"></span>
                  @if (elsewhere(r)) {
                    <span>This row stays as it is. The Super Admin can change it.</span>
                  } @else if (stays(r)) {
                    <span>{{ given(r) }}</span>
                    @if (tooFew(r); as why) {<span class="few" role="status">{{ why }}</span>}
                  } @else {
                    <button type="button" class="btn small" [attr.aria-label]="'Remove row ' + (i + 1)" [disabled]="disabled()" (click)="remove(i)"><app-icon name="x" [size]="14" />Remove</button>
                  }
                </div>
              </div>
            }
          </div>
        } @else {
          <p class="rhint">No barangay yet. Optional: without one, staff choose the warehouse on hand-out day.</p>
        }
        <div class="racts">
          <button class="btn small" type="button" [disabled]="disabled() || rows().length >= max || !stock().warehouses().length || !stock().items().length" (click)="add()">
            <app-icon name="plus" [size]="14" />Add a barangay
          </button>
          <!-- Beginner-clear pass (22 Dec 2026): the count in plain words; the limit only once it is reached. -->
          @if (rows().length >= max) {
            <span class="rhint">The plan is full: {{ max }} rows.</span>
          } @else if (rows().length) {
            <span class="rhint">{{ rows().length }} {{ rows().length === 1 ? 'row' : 'rows' }} in the plan</span>
          }
        </div>
      }
  `,
  styles: [
    RELIEF_STYLES,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    /* Each barangay row on two lines (Ella, 22 Dec 2026): five columns, then the dates and Remove; one column on a phone. */
    .prows{container-type:inline-size;display:flex;flex-direction:column;font-size:var(--fs-sm);min-width:0}
    /* End-to-end run (22 Dec 2026): at a 1017 px window the longest barangay, warehouse and item names show whole; the
       two number columns give up the room they did not use. */
    .phead,.prow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr) minmax(0,1.3fr) 5rem 4.5rem;gap:var(--s-1) var(--s-2);align-items:center}
    .phead{padding:0 0 var(--s-1);border-bottom:1px solid var(--line);font-size:var(--fs-xs);font-weight:500;color:var(--muted)}
    .phead span{white-space:nowrap}
    .prow{padding:var(--s-2) 0;border-bottom:1px solid var(--line)}
    .prow select,.prow input{height:var(--ctl-sm);min-width:0;width:100%;max-width:100%;box-sizing:border-box}
    /* A chosen warehouse or item stays on one line; a long name ends in "…" inside its select. */
    .prow select{white-space:nowrap;text-overflow:ellipsis}
    .prow input{padding:0 var(--s-2);border:1px solid var(--muted);border-radius:var(--r-md);background:var(--white);color:var(--ink);font-size:var(--fs-sm)}
    .prow .num{white-space:nowrap;color:var(--ink)}
    .pdates{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-1) var(--s-3);color:var(--muted);font-size:var(--fs-xs)}
    .pdates label{display:inline-flex;align-items:center;gap:var(--s-2);white-space:nowrap}
    .pdates input{width:auto}
    .pdates .sp{flex:1 1 auto}
    .pdates .few{flex:1 1 100%;color:var(--gold-800)}
    .prow .qbox{display:contents}
    /* On a phone the row of titles is gone, so the figure and the quantity carry their own. */
    @container (max-width: 30rem){.phead{display:none}.prow{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
      .prow .qbox{display:block}.prow .num::before,.prow .qbox::before{content:attr(data-label);display:block;color:var(--muted);font-size:var(--fs-xs)}}
    .free{display:flex;flex-direction:column;gap:var(--s-1);padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--paper);min-width:0;overflow-x:auto;container-type:inline-size}
    .free h3{margin:0;font-size:var(--fs-sm);font-weight:600;color:var(--ink)}
    .ftable{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
    .ftable thead th{text-align:left;font-weight:500;font-size:var(--fs-xs);color:var(--muted);padding:0 var(--s-2) var(--s-1);white-space:nowrap}
    .ftable td,.ftable th.wh{padding:var(--s-1) var(--s-2);border-top:1px solid var(--line);vertical-align:middle;text-align:left}
    .ftable th.wh{font-weight:500;color:var(--ink)}
    .ftable .num{white-space:nowrap}
    .ftable .act{width:1%}
    .ftable td.none{color:var(--muted)}
    .ftable tr.over td{color:var(--rose)}
    /* Look check (25 Dec 2026): on a phone "Use" stood past the right edge. Each item is a short card there, with it in sight. */
    @container (max-width: 30rem){
      .ftable,.ftable tbody{display:block}
      .ftable thead{display:none}
      .ftable tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) auto;align-items:center;gap:var(--s-1) var(--s-2);padding:var(--s-2) 0;border-top:1px solid var(--line)}
      .ftable td,.ftable th.wh{padding:0;border-top:0}
      .ftable th.wh,.ftable td:not(.num):not(.act){grid-column:1/-1}
      .ftable .act{width:auto}
      .ftable td.num::before{content:attr(data-label);display:block;color:var(--muted);font-size:var(--fs-xs)}
    }`,
  ],
})
export class ReliefPlanEditor {
  readonly stock = input.required<PlanStock>();
  readonly office = input.required<string>();
  readonly rows = model<PlanRow[]>([]);
  readonly disabled = input(false);
  /** R6 (25 Dec 2026), the plan of an operation that is running: what already left the warehouse, and what is on hold there. */
  readonly soFar = input<PlanSoFar>(NOTHING_YET);
  /**
   * A row whose packs left, or are on hold for families, keeps its barangay and item and can't be removed, or its hand-outs
   * would leave the plan and the closing report. Its warehouse, quantity and days can still change.
   */
  protected stays(r: PlanRow) {
    return this.soFar().out.has(r.id) || this.soFar().holds.has(r.id);
  }
  /** Said above the rows: why some of them can't be taken out. */
  protected readonly keeps = computed(() => {
    const { out, holds } = this.soFar();
    if (holds.size) return ' A barangay that already got some, or has packs on hold, keeps its row.';
    return out.size ? ' A barangay that already got some keeps its row.' : '';
  });
  /** The operation runs already, so "start without a plan" is no way out. */
  readonly running = input(false);
  protected readonly max = PLAN_MAX_ROWS;
  /** Why no row can be added: someone with no warehouse of their own can't add one in Inventory either. */
  protected readonly none = computed(() =>
    this.stock().unassigned()
      ? 'You aren’t assigned to a warehouse yet, so you can’t plan from one. Ask the Super Admin.'
      : 'No warehouse or item you can use yet. Add them in Inventory' + (this.running() ? ' first.' : ', or start without a plan.'),
  );
  /** Saved by someone else, from a warehouse that isn't assigned to this person. */
  protected elsewhere(r: PlanRow) {
    return notAssigned(r, this.stock().look().known);
  }
  /** "200 packs", "1 pack": an amount and its unit as people read it. */
  protected readonly q = qtyUnit;
  /** What the rows take from each warehouse so far, per warehouse and item (planKey). */
  private readonly planned = computed(() => {
    const items = this.stock().items(),
      sums = new Map<string, bigint>();
    for (const r of this.rows()) {
      const item = items.find((i) => i.id === r.item_id);
      if (!r.warehouse_id || !item) continue;
      const k = planKey(r.warehouse_id, r.item_id);
      sums.set(k, (sums.get(k) ?? 0n) + stillToGive(r, item.precision, this.soFar()));
    }
    return sums;
  });
  /**
   * "Free to give now" (Ella, 22 Dec 2026): every warehouse in use of the office (PlanStock leaves out removed ones and
   * other offices'), each item it can give now or the plan already takes from it, with the plan's share so far.
   */
  readonly freeNow = computed(() => {
    const s = this.stock(),
      free = s.giveable(),
      planned = this.planned();
    if (!free) return [];
    const items = [...s.items()].sort((a, b) => a.name.localeCompare(b.name));
    return s.warehouses().map((w) => ({
      id: w.id,
      name: w.name,
      lines: items.flatMap((it) => {
        const key = planKey(w.id, it.id),
          f = free.get(key) ?? 0n,
          p = planned.get(key) ?? 0n;
        return f > 0n || p > 0n
          ? [
              {
                key,
                itemId: it.id,
                item: it.name,
                unit: it.unit_code,
                free: fromUnits(f, it.precision),
                planned: fromUnits(p, it.precision),
                over: p > f,
              },
            ]
          : [];
      }),
    }));
  });
  /** A row a Use button fills: the first without a warehouse in use, or a new one while there is room. */
  private openRow() {
    const inUse = new Set(
      this.stock()
        .warehouses()
        .map((w) => w.id),
    );
    return this.rows().findIndex((r) => (!r.warehouse_id || !inUse.has(r.warehouse_id)) && !this.elsewhere(r) && !this.stays(r));
  }
  readonly canUse = computed(() => this.openRow() >= 0 || this.rows().length < this.max);
  /** Fills a warehouse and item into the first row without a warehouse, or adds a row with them. */
  use(warehouse: string, item: string) {
    if (this.disabled()) return;
    const i = this.openRow();
    if (i >= 0) {
      this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, warehouse_id: warehouse, item_id: item } : r)));
      return;
    }
    if (this.rows().length >= this.max) return;
    const last = this.rows().at(-1);
    this.rows.update((list) => [
      ...list,
      {
        id: crypto.randomUUID(),
        barangay_id: '',
        warehouse_id: warehouse,
        item_id: item,
        planned_quantity: '',
        from: last?.from ?? '',
        to: last?.to ?? '',
      },
    ]);
  }
  /** The chosen warehouse's or item's whole name, shown on hover when a narrow window cuts it in its box. */
  nameOf(list: readonly { id: string; name: string }[], id: string): string | null {
    return list.find((x) => x.id === id)?.name ?? null;
  }
  /** "120 packs already handed out · 40 packs on hold for its families", in place of Remove. */
  given(r: PlanRow) {
    const item = this.stock()
        .items()
        .find((i) => i.id === r.item_id),
      say = (n: bigint | undefined, what: string, uncounted: string) =>
        n === undefined ? [] : [item && n > 0n ? `${qtyUnit(fromUnits(n, item.precision), item.unit_code)} ${what}` : uncounted];
    return [
      ...say(this.soFar().out.get(r.id), 'already handed out', 'Already handed out to some families'),
      ...say(this.soFar().holds.get(r.id), 'on hold for its families', 'On hold for some families'),
    ].join(' · ');
  }
  /** 26 Dec 2026: fewer planned than this barangay got or has on hold was saved without a word. Save still takes it. */
  tooFew(r: PlanRow) {
    const item = this.stock()
        .items()
        .find((i) => i.id === r.item_id),
      done = (this.soFar().out.get(r.id) ?? 0n) + (this.soFar().holds.get(r.id) ?? 0n),
      planned = item ? toUnits(r.planned_quantity, item.precision) : null;
    if (!item || planned === null || planned >= done) return '';
    return `The quantity is lower than that. To keep the plan right, enter at least ${fromUnits(done, item.precision)}.`;
  }
  free(r: PlanRow) {
    const s = this.stock(),
      item = s.items().find((i) => i.id === r.item_id),
      free = s.giveable();
    if (!r.warehouse_id || !item || !free || this.elsewhere(r)) return '–';
    return qtyUnit(fromUnits(free.get(planKey(r.warehouse_id, r.item_id)) ?? 0n, item.precision), item.unit_code);
  }
  set(i: number, key: keyof PlanRow, value: string) {
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, [key]: value ?? '' } : r)));
  }
  add() {
    const last = this.rows().at(-1),
      // The warehouse and item above are copied, but not from a row whose warehouse isn't this person's.
      own = this.rows()
        .filter((r) => !this.elsewhere(r))
        .at(-1),
      s = this.stock();
    this.rows.update((list) => [
      ...list,
      {
        id: crypto.randomUUID(),
        barangay_id: '',
        warehouse_id: own?.warehouse_id ?? (s.warehouses().length === 1 ? s.warehouses()[0]!.id : ''),
        item_id: own?.item_id ?? (s.items().length === 1 ? s.items()[0]!.id : ''),
        planned_quantity: '',
        from: last?.from ?? '',
        to: last?.to ?? '',
      },
    ]);
  }
  remove(i: number) {
    this.rows.update((list) => list.filter((_, j) => j !== i));
  }
  reload() {
    void this.stock().load(this.office(), true);
  }
}
