import { Component, computed, inject, input, model } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { batchName } from '../../core/relief-batch-name';
import { qtyUnit } from '../../core/relief-qty';
import { STOCK_STATUS, useFirst } from '../../core/relief-stock-status';
import { ServerClock } from '../../core/server-clock';
import { expiryText, heldNote, type StockRow } from '../../core/relief-stock-table';
import type { StockLot } from '../../core/relief-stock-api';
import { Pager, pageOf } from '../pager';

export const STOCK_BASE = '/sakuna/relief-and-logistics';

/**
 * Inventory's two lists on a phone (live test X2, 25 Dec 2026): each row is a short block, not a table squeezed until its
 * numbers can't be read. The name and the status share the first line, where it is comes next, and the figures stand
 * side by side under their own small labels.
 */
export const STOCK_BLOCK_CSS = `
  @container fit (max-width: 520px) {
    tbody tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; gap: var(--s-2) var(--s-3); padding: var(--s-3) var(--s-4); }
    tbody td, tbody td.fit { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: var(--s-0); min-width: 0; padding: 0; white-space: normal; }
    tbody td::before { margin: 0; }
    tbody td:first-child, tbody td[data-label='Where'], tbody tr.none td[data-label='Warehouse'] { grid-column: span 2; }
    tbody td[data-label='Status'] { grid-area: 1 / 3; align-items: flex-end; }
    tbody td[data-label='Status']::before, tbody td[data-label='']::before { content: none; }
    tbody td[data-label='Warehouse'], tbody tr.none td:first-child, tbody td[colspan]:first-child { grid-column: 1 / -1; }
    tbody td .two small { min-width: 0; }
  }
`;

/**
 * Inventory's stock table (master table, Ella, 22 Dec 2026), also on a warehouse's and an item's page: one row per batch,
 * ten to a page. Secondary facts sit on a muted second line inside their cell (the batch under the item, the barangay
 * under the warehouse, what is held under Free to give), so the table fits its card at a 1017 px window without
 * scrolling sideways; the number, date and status columns take only their content's width. A row opens the batch's own
 * page; a "No stock yet" row opens its warehouse's page.
 */
@Component({
  selector: 'app-stock-list',
  imports: [RouterLink, Pager],
  template: `
    <div class="scroll-x fit">
      <table class="as-cards">
        <caption class="sr-only">
          {{ caption() }}
        </caption>
        <!-- No column headings over an empty table: only its "No stock yet" line. -->
        @if (rows().length) {
          <thead>
            <tr>
              <th scope="col">{{ hide() === 'item' ? 'Batch' : 'Item · batch' }}</th>
              @if (hide() !== 'warehouse') {
                <th scope="col">Warehouse</th>
              }
              <th scope="col" class="fit">On hand</th>
              <th scope="col" class="fit">Free to give</th>
              <th scope="col" class="fit">Expires</th>
              <th scope="col" class="fit">Status</th>
            </tr>
          </thead>
        }
        <tbody>
          @for (r of shown(); track r.key) {
            @if (r.kind === 'lot') {
              @let l = r.lot;
              @let st = statusOf(r);
              <tr class="go" (click)="open(r)">
                <td>
                  <span class="two">
                    <a [routerLink]="[base, 'inventory', l.lot_id]" (click)="$event.stopPropagation()">{{
                      hide() === 'item' ? batchName(l.lot_code) : l.item.name
                    }}</a>
                    @if (hide() !== 'item') {
                      &ngsp;<small>{{ batchName(l.lot_code) }}</small>
                    }
                  </span>
                </td>
                @if (hide() !== 'warehouse') {
                  <td data-label="Warehouse">
                    <span class="two"
                      >{{ r.warehouse.name }}
                      <!-- Remove warehouse (22 Dec 2026): a removed warehouse's stock still shows, marked, until it is moved out. -->
                      @if (placeLine(r.warehouse); as b) {
                        <small>{{ b }}</small>
                      }
                    </span>
                  </td>
                }
                <td data-label="On hand" class="fit num">
                  @if (l.balance.on_hand === null) {
                    <span title="Not counted yet">—</span>
                  } @else {
                    {{ qty(l.balance.on_hand, l.unit.unit_code) }}
                  }
                </td>
                <td data-label="Free to give" class="fit num">
                  <span class="two"
                    >@if (l.balance.available === null) {
                      <span title="Not counted yet">—</span>
                    } @else {
                      {{ qty(l.balance.available, l.unit.unit_code) }}
                    }
                    @if (held(l); as h) {
                      <small>{{ h }}</small>
                    }
                  </span>
                </td>
                <!-- DR-54 (24 Dec 2026): goods that expire within 3 months say "Use first" under their date. -->
                <td data-label="Expires" class="fit">
                  <span class="two"
                    >{{ expires(l) }}
                    @if (useFirst(l)) {
                      <small class="usefirst" title="Expires within 3 months: give it before newer stock.">Use first</small>
                    }
                  </span>
                </td>
                <td data-label="Status" class="fit">
                  <span class="pill plain {{ st.tone }}" [attr.title]="st.title">{{ st.label }}</span>
                </td>
              </tr>
            } @else {
              <tr class="go none" (click)="open(r)">
                <td><span class="muted">No stock yet</span></td>
                @if (hide() !== 'warehouse') {
                  <td data-label="Warehouse">
                    <span class="two"
                      ><a [routerLink]="[base, 'warehouses', r.warehouse.id]" (click)="$event.stopPropagation()">{{ r.warehouse.name }}</a>
                      @if (barangay()(r.warehouse.barangay_id); as b) {
                        <small>{{ b }}</small>
                      }
                    </span>
                  </td>
                }
                <td colspan="4" data-label="">
                  @if (receiveInto()) {
                    <a
                      [routerLink]="[base, 'stock-receive']"
                      [queryParams]="{ warehouse: r.warehouse.id }"
                      (click)="$event.stopPropagation()"
                      >Receive stock into it</a
                    >
                  }
                </td>
              </tr>
            }
          } @empty {
            <tr>
              <td [attr.colspan]="hide() === 'warehouse' ? 5 : 6" class="muted">{{ empty() }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    @if (rows().length > 10) {
      <div class="foot"><app-pager [total]="rows().length" [(page)]="page" [label]="'Pages of ' + caption().toLowerCase()" /></div>
    }
  `,
  styles: [
    `
    :host { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; }
    /* The table reaches the card's edges; its first and last cells keep the card's inner padding. */
    .scroll-x { margin: 0 calc(-1 * var(--s-4)); }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: var(--s-2); text-align: left; vertical-align: top; font-size: var(--fs-sm); color: var(--text); }
    th:first-child, td:first-child { padding-left: var(--s-4); }
    th:last-child, td:last-child { padding-right: var(--s-4); }
    thead th { padding-top: 0; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); white-space: nowrap; }
    tbody tr { border-top: 1px solid var(--line); }
    /* Number, date and status columns are as wide as their content; the item and warehouse share the rest. */
    /* Cells only: the wrapper's own .fit (the global narrow-box size container) must keep its full width. */
    th.fit, td.fit { width: 1%; white-space: nowrap; }
    .num { font-variant-numeric: tabular-nums; color: var(--ink); }
    .two { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
    .two small { font-size: var(--fs-xs); color: var(--muted); font-weight: 400; }
    .two small.usefirst { color: var(--gold-800); font-weight: 500; }
    tr.go { cursor: pointer; }
    tr.go:hover { background: var(--paper); }
    td a { color: var(--ink); font-weight: 500; text-decoration: none; }
    td a:hover { color: var(--brand-700); text-decoration: underline; }
    tr.none td[colspan] a { color: var(--brand-700); }
    .muted { color: var(--muted); }
    .foot { display: flex; }
  `,
    STOCK_BLOCK_CSS,
  ],
})
export class StockList {
  readonly rows = input.required<readonly StockRow[]>();
  readonly page = model(0);
  /** The barangay's short name for a warehouse's second line ('' when unknown). */
  readonly barangay = input<(id: string) => string>(() => '');
  /** A warehouse's page leaves out the Warehouse column; an item's names only the batch. */
  readonly hide = input<'warehouse' | 'item' | null>(null);
  /** "Receive stock into it" on a "No stock yet" row: only for someone who can receive and make the first batch. */
  readonly receiveInto = input(false);
  readonly caption = input('Stock by batch');
  readonly empty = input('No stock here.');
  protected readonly base = STOCK_BASE;
  protected readonly batchName = batchName;
  protected readonly expires = expiryText;
  private readonly serverClock = inject(ServerClock);
  protected readonly useFirst = (l: StockLot) => useFirst(l, this.serverClock.near());
  protected readonly held = heldNote;
  protected readonly shown = computed(() => pageOf([...this.rows()], this.page()).rows);
  private readonly router = inject(Router);
  protected statusOf(r: Extract<StockRow, { kind: 'lot' }>) {
    return STOCK_STATUS[r.status];
  }
  protected qty(value: string, unit: string) {
    return qtyUnit(value, unit);
  }
  /** The warehouse cell's second line: its barangay, and "Removed" for a removed warehouse whose stock still shows. */
  protected placeLine(w: StockRow['warehouse']) {
    return [this.barangay()(w.barangay_id), w.active === false ? 'Removed' : ''].filter(Boolean).join(' · ');
  }
  /** The row's own page: the batch's, or for "No stock yet" the warehouse's. */
  protected open(r: StockRow) {
    void this.router.navigate(r.kind === 'lot' ? [this.base, 'inventory', r.lot.lot_id] : [this.base, 'warehouses', r.warehouse.id]);
  }
}
