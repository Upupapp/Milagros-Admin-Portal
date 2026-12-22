import { Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PLAN_MAX_ROWS, PlanStock, fromUnits, planKey, toUnits, type PlanRow } from '../../core/relief-plan';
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
      <p class="rhint">For each barangay: the warehouse the goods come from, how many, and the hand-out days. Nothing is held now: stock comes off when a family collects.</p>
      @if (stock().error()) {
        <div class="rnote bad" role="alert">
          <p>{{ stock().error() }}</p>
          <div class="racts"><button class="btn small" type="button" (click)="reload()">Try again</button></div>
        </div>
      } @else if (!stock().giveable()) {
        <p class="rhint" role="status">Reading the warehouses and the stock free to give…</p>
      } @else {
        @if (!stock().warehouses().length || !stock().items().length) {
          <p class="rnote warn" role="status">This office has no warehouse or item in use yet, so no plan can be made. Add them in Inventory › Warehouses and Items, or start without a plan.</p>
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
                  <th scope="col" class="num">In this plan</th>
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
                      <td class="num">{{ l.free }} {{ l.unit }}</td>
                      <td class="num">{{ l.planned }} {{ l.unit }}</td>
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
          <div class="scroll-x">
            <table class="ptable">
              <caption class="sr-only">Distribution plan</caption>
              <thead>
                <tr>
                  <th scope="col">Barangay</th>
                  <th scope="col">From warehouse</th>
                  <th scope="col">Item</th>
                  <th scope="col" class="num">Free now</th>
                  <th scope="col">Quantity</th>
                  <th scope="col">Hand out from</th>
                  <th scope="col">To</th>
                  <th scope="col"><span class="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.id; let i = $index) {
                  <tr>
                    <td>
                      <select [attr.name]="'plan-b-' + i" [attr.aria-label]="'Barangay, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.barangay_id" (ngModelChange)="set(i, 'barangay_id', $event)">
                        <option value="">Choose</option>
                        @for (b of stock().barangays(); track b.id) {
                          <option [value]="b.id">{{ b.name }}</option>
                        }
                      </select>
                    </td>
                    <td>
                      <select [attr.name]="'plan-w-' + i" [attr.aria-label]="'Warehouse, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.warehouse_id" (ngModelChange)="set(i, 'warehouse_id', $event)">
                        <option value="">Choose</option>
                        @for (w of stock().warehouses(); track w.id) {
                          <option [value]="w.id">{{ w.name }}</option>
                        }
                      </select>
                    </td>
                    <td>
                      <select [attr.name]="'plan-i-' + i" [attr.aria-label]="'Item, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.item_id" (ngModelChange)="set(i, 'item_id', $event)">
                        <option value="">Choose</option>
                        @for (it of stock().items(); track it.id) {
                          <option [value]="it.id">{{ it.name }}</option>
                        }
                      </select>
                    </td>
                    <td class="num">{{ free(r) }}</td>
                    <td>
                      <input class="qty" [attr.name]="'plan-q-' + i" inputmode="decimal" maxlength="25" [attr.aria-label]="'Quantity, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.planned_quantity" (ngModelChange)="set(i, 'planned_quantity', $event)" />
                    </td>
                    <td><input [attr.name]="'plan-f-' + i" type="date" [attr.aria-label]="'Hand out from, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.from" (ngModelChange)="set(i, 'from', $event)" /></td>
                    <td><input [attr.name]="'plan-t-' + i" type="date" [attr.aria-label]="'Hand out to, row ' + (i + 1)" [disabled]="disabled()" [ngModel]="r.to" (ngModelChange)="set(i, 'to', $event)" /></td>
                    <td>
                      <button type="button" class="ibtn" [attr.aria-label]="'Remove row ' + (i + 1)" [disabled]="disabled()" (click)="remove(i)"><app-icon name="x" [size]="14" /></button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="rhint">No barangay in the plan yet. A plan is optional: without one, staff choose the warehouse on hand-out day.</p>
        }
        <div class="racts">
          <button class="btn small" type="button" [disabled]="disabled() || rows().length >= max || !stock().warehouses().length || !stock().items().length" (click)="add()">
            <app-icon name="plus" [size]="14" />Add a barangay
          </button>
          <span class="rhint">{{ rows().length }} {{ rows().length === 1 ? 'row' : 'rows' }}, up to {{ max }}</span>
        </div>
      }
  `,
  styles: [
    RELIEF_STYLES,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .ptable{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
    .ptable th{text-align:left;font-weight:500;color:var(--muted);padding:var(--s-1) var(--s-2);border-bottom:1px solid var(--line);white-space:nowrap}
    .ptable td{padding:var(--s-1) var(--s-2);border-bottom:1px solid var(--line);vertical-align:middle}
    .ptable select,.ptable input{height:var(--ctl-sm);min-width:0;width:100%}
    /* At the laptop's width the selects kept too little room to show what is chosen (a Use button fills them). */
    .ptable select{min-width:8rem;white-space:nowrap}
    /* The "Remove" header's screen-reader text stays inside the scrolling box, so the page never scrolls sideways. */
    .scroll-x{position:relative}
    .ptable .qty{width:6rem}.ptable .num{white-space:nowrap}
    .free{display:flex;flex-direction:column;gap:var(--s-1);padding:var(--s-2) var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--paper);min-width:0;overflow-x:auto}
    .free h3{margin:0;font-size:var(--fs-sm);font-weight:600;color:var(--ink)}
    .ftable{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
    .ftable thead th{text-align:left;font-weight:500;font-size:var(--fs-xs);color:var(--muted);padding:0 var(--s-2) var(--s-1);white-space:nowrap}
    .ftable td,.ftable th.wh{padding:var(--s-1) var(--s-2);border-top:1px solid var(--line);vertical-align:middle;text-align:left}
    .ftable th.wh{font-weight:500;color:var(--ink)}
    .ftable .num{white-space:nowrap}
    .ftable .act{width:1%}
    .ftable td.none{color:var(--muted)}
    .ftable tr.over td{color:var(--rose)}`,
  ],
})
export class ReliefPlanEditor {
  readonly stock = input.required<PlanStock>();
  readonly office = input.required<string>();
  readonly rows = model<PlanRow[]>([]);
  readonly disabled = input(false);
  protected readonly max = PLAN_MAX_ROWS;
  /** What the rows plan so far, per warehouse and item (planKey). */
  private readonly planned = computed(() => {
    const items = this.stock().items(),
      sums = new Map<string, bigint>();
    for (const r of this.rows()) {
      const item = items.find((i) => i.id === r.item_id);
      if (!r.warehouse_id || !item) continue;
      const k = planKey(r.warehouse_id, r.item_id);
      sums.set(k, (sums.get(k) ?? 0n) + (toUnits(r.planned_quantity, item.precision) ?? 0n));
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
    return this.rows().findIndex((r) => !r.warehouse_id || !inUse.has(r.warehouse_id));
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
  free(r: PlanRow) {
    const s = this.stock(),
      item = s.items().find((i) => i.id === r.item_id),
      free = s.giveable();
    if (!r.warehouse_id || !item || !free) return '–';
    return fromUnits(free.get(planKey(r.warehouse_id, r.item_id)) ?? 0n, item.precision) + ' ' + item.unit_code;
  }
  set(i: number, key: keyof PlanRow, value: string) {
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, [key]: value ?? '' } : r)));
  }
  add() {
    const last = this.rows().at(-1),
      s = this.stock();
    this.rows.update((list) => [
      ...list,
      {
        id: crypto.randomUUID(),
        barangay_id: '',
        warehouse_id: last?.warehouse_id ?? (s.warehouses().length === 1 ? s.warehouses()[0]!.id : ''),
        item_id: last?.item_id ?? (s.items().length === 1 ? s.items()[0]!.id : ''),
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
