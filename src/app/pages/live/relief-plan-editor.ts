import { Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PLAN_MAX_ROWS, PlanStock, fromUnits, planKey, toUnits, type PlanRow } from '../../core/relief-plan';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES } from './relief-kit';

/**
 * Relief stage C (21 Dec 2026), New operation step 2: the distribution plan, one row per barangay and item. Each row
 * shows the stock free to give in its warehouse now; a new row copies the warehouse and item above it, so a plan for
 * many barangays is quick to fill. The plan holds nothing: stock comes off when a family collects. Fields carry a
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
          @if (totals().length) {
            <ul class="totals" aria-label="Planned against the stock free to give">
              @for (t of totals(); track t.key) {
                <li [class.over]="t.over"><b>{{ t.planned }}</b> of {{ t.free }} {{ t.unit }} {{ t.item }} free in {{ t.warehouse }}</li>
              }
            </ul>
          }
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
    .ptable .qty{width:6rem}.ptable .num{white-space:nowrap}
    .totals{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:var(--s-2);font-size:var(--fs-sm);color:var(--text)}
    .totals li{padding:var(--s-1) var(--s-2);border:1px solid var(--line);border-radius:var(--r-sm);background:var(--white)}
    .totals li.over{border-color:var(--rose);background:var(--rose-50);color:var(--rose)}`,
  ],
})
export class ReliefPlanEditor {
  readonly stock = input.required<PlanStock>();
  readonly office = input.required<string>();
  readonly rows = model<PlanRow[]>([]);
  readonly disabled = input(false);
  protected readonly max = PLAN_MAX_ROWS;
  /** Planned against free, per warehouse and item in the plan. */
  readonly totals = computed(() => {
    const s = this.stock(),
      free = s.giveable(),
      sums = new Map<string, bigint>();
    if (!free) return [];
    for (const r of this.rows()) {
      const item = s.items().find((i) => i.id === r.item_id);
      if (!r.warehouse_id || !item) continue;
      const k = planKey(r.warehouse_id, r.item_id);
      sums.set(k, (sums.get(k) ?? 0n) + (toUnits(r.planned_quantity, item.precision) ?? 0n));
    }
    return [...sums].map(([key, planned]) => {
      const [w, i] = key.split('|') as [string, string],
        item = s.items().find((x) => x.id === i)!,
        f = free.get(key) ?? 0n;
      return {
        key,
        planned: fromUnits(planned, item.precision),
        free: fromUnits(f, item.precision),
        unit: item.unit_code,
        item: item.name,
        warehouse: s.warehouses().find((x) => x.id === w)?.name ?? 'a warehouse',
        over: planned > f,
      };
    });
  });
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
