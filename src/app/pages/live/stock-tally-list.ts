import { Component, computed, inject, input, model, output } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { unitFor } from '../../core/relief-qty';
import { STOCK_STATUS } from '../../core/relief-stock-status';
import { countText, heldLine, tallyLines, type ItemRow, type TallyRow, type TallyState } from '../../core/relief-stock-tally';
import { Pager, pageOf } from '../pager';
import { STOCK_BASE, STOCK_BLOCK_CSS } from './stock-list';

/** The page of one item in one warehouse: what came in and what went out (plain tally, 22 Dec 2026). */
export const tallyLink = (r: Pick<ItemRow, 'item' | 'warehouse'>) => [STOCK_BASE, 'items', r.item.id, r.warehouse.id];

/**
 * Inventory's table as a plain stock tally (Ella, 22 Dec 2026): one row per item per warehouse, ten to a page. Item, where
 * it is, what came in, what was handed out, what is in stock now, its earliest expiry and its status. When moves or count
 * corrections mean Received − Handed out is not In stock, one small grey line under In stock names them, so the row
 * always adds up; what is held for a hand-out today is one more grey line. A row opens that item in that warehouse.
 */
@Component({
  selector: 'app-stock-tally-list',
  imports: [RouterLink, Pager],
  template: `
    <div class="scroll-x fit">
      <table class="as-cards" [class.few]="!ledger()">
        <caption class="sr-only">
          {{ caption() }}
        </caption>
        @if (rows().length) {
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Where</th>
              @if (ledger()) {
                <th scope="col" class="fit">Received</th>
                <th scope="col" class="fit">Handed out</th>
              }
              <th scope="col" class="fit">In stock</th>
              <th scope="col" class="fit">Expires</th>
              <th scope="col" class="fit">Status</th>
            </tr>
          </thead>
        }
        <tbody>
          @for (r of shown(); track r.key) {
            @if (r.kind === 'item') {
              @let st = statusOf(r);
              @let t = stateOf(r);
              <tr class="go" (click)="open(r)">
                <td>
                  <span class="two"
                    ><a [routerLink]="link(r)" (click)="$event.stopPropagation()">{{ r.item.name }}</a>&ngsp;<small
                      >Counted in {{ units(r) }}</small
                    ></span
                  >
                </td>
                <td data-label="Where">
                  <span class="two"
                    >{{ r.warehouse.name }}
                    @if (placeLine(r.warehouse); as b) {
                      <small>{{ b }}</small>
                    }
                  </span>
                </td>
                @if (ledger()) {
                  @if (r.inStock === null) {
                    <td data-label="Received" class="fit num"><span class="muted" title="Not counted yet">—</span></td>
                    <td data-label="Handed out" class="fit num"><span class="muted" title="Not counted yet">—</span></td>
                  } @else if (t?.state === 'done') {
                    <td data-label="Received" class="fit num">{{ n(t.tally.received, r) }}</td>
                    <td data-label="Handed out" class="fit num">{{ n(t.tally.handedOut, r) }}</td>
                  } @else if (t?.state === 'failed') {
                    <td data-label="Received" class="fit" colspan="2">
                      <span class="two"
                        ><span class="muted">Could not count</span>&ngsp;<button
                          type="button"
                          class="tlink"
                          (click)="$event.stopPropagation(); retry.emit(r)"
                        >
                          Try again
                        </button></span
                      >
                    </td>
                  } @else if (t?.state === 'long') {
                    <!-- More than 2,000 entries (25 Dec 2026): trying again can't help, and the item's own page says the rest. -->
                    <td data-label="Received" class="fit" colspan="2">
                      <span class="two"><span class="muted">Too many entries</span>&ngsp;<small>to add up here</small></span>
                    </td>
                  } @else {
                    <td data-label="Received" class="fit num"><span class="muted" role="status" aria-label="Counting">…</span></td>
                    <td data-label="Handed out" class="fit num"><span class="muted" aria-hidden="true">…</span></td>
                  }
                }
                <td data-label="In stock" class="fit num">
                  <span class="two"
                    >@if (r.inStock === null) {
                      <span class="muted" title="Not counted yet">—</span>
                    } @else {
                      <b>{{ n(r.inStock, r) }}</b>
                    }
                    @if (ledger() && t?.state === 'done') {
                      @for (line of lines(t.tally, r); track line) {
                        &ngsp;<small>{{ line }}</small>
                      }
                    }
                    @if (held(r); as h) {
                      &ngsp;<small>{{ h }}</small>
                    }
                  </span>
                </td>
                <td data-label="Expires" class="fit">{{ r.expires }}</td>
                <td data-label="Status" class="fit">
                  <span class="pill plain {{ st.tone }}" [attr.title]="st.title">{{ st.label }}</span>
                </td>
              </tr>
            } @else {
              <tr class="go none" (click)="openWarehouse(r.warehouse.id)">
                <td><span class="muted">Nothing here yet</span></td>
                <td data-label="Where">
                  <span class="two"
                    ><a [routerLink]="[base, 'warehouses', r.warehouse.id]" (click)="$event.stopPropagation()">{{ r.warehouse.name }}</a>
                    @if (barangay()(r.warehouse.barangay_id); as b) {
                      <small>{{ b }}</small>
                    }
                  </span>
                </td>
                <td [attr.colspan]="ledger() ? 5 : 3" data-label="">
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
              <td [attr.colspan]="ledger() ? 7 : 5" class="muted">{{ empty() }}</td>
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
    /* Number, date and status columns are as wide as their content; the item and the warehouse share the rest. */
    th.fit, td.fit { width: 1%; white-space: nowrap; }
    .num { font-variant-numeric: tabular-nums; color: var(--ink); }
    .num b { font-weight: 500; }
    .two { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; overflow-wrap: anywhere; }
    .two small { font-size: var(--fs-xs); color: var(--muted); font-weight: 400; }
    /* The grey lines under In stock may wrap, so a long one ("3 fewer after a count") never pushes the table past its
       card at a 1017 px window; the column keeps room for a short line on one row. */
    .num .two small { white-space: normal; min-width: 8rem; }
    tr.go { cursor: pointer; }
    tr.go:hover { background: var(--paper); }
    td a { color: var(--ink); font-weight: 500; text-decoration: none; }
    td a:hover { color: var(--brand-700); text-decoration: underline; }
    tr.none td[colspan] a { color: var(--brand-700); }
    .tlink { align-self: flex-start; padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-size: var(--fs-xs); font-weight: 500; cursor: pointer; }
    .tlink:hover { text-decoration: underline; }
    .muted { color: var(--muted); }
    .foot { display: flex; }
  `,
    STOCK_BLOCK_CSS,
    // On a phone: where it is and when it expires on one line, then Received, Handed out and In stock side by side.
    `
    @container fit (max-width: 520px) {
      tbody td[data-label='Expires'] { grid-area: 2 / 3; }
      tbody td[data-label='Received'][colspan] { grid-column: span 2; }
      .few tbody tr:not(.none) td[data-label='Where'] { grid-column: 1; }
    }
  `,
  ],
})
export class StockTallyList {
  readonly rows = input.required<readonly TallyRow[]>();
  /** The counted tallies by row key (Received, Handed out, and what makes them add up). */
  readonly tallies = input<ReadonlyMap<string, TallyState>>(new Map());
  readonly page = model(0);
  /** The barangay's short name for a warehouse's second line ('' when unknown). */
  readonly barangay = input<(id: string) => string>(() => '');
  /** Received and Handed out come from the stock record: only for someone whose access includes it. */
  readonly ledger = input(true);
  /** "Receive stock into it" on a "Nothing here yet" row: only for someone who can receive and make the first batch. */
  readonly receiveInto = input(false);
  readonly caption = input('Stock by item and warehouse');
  readonly empty = input('No stock here.');
  /** Try again on a row that could not be counted. */
  readonly retry = output<ItemRow>();
  protected readonly base = STOCK_BASE;
  protected readonly link = tallyLink;
  protected readonly held = heldLine;
  protected readonly shown = computed(() => pageOf([...this.rows()], this.page()).rows);
  private readonly router = inject(Router);
  protected statusOf(r: ItemRow) {
    return STOCK_STATUS[r.status];
  }
  protected stateOf(r: ItemRow): TallyState | undefined {
    return this.tallies().get(r.key);
  }
  protected n(v: bigint, r: ItemRow) {
    return countText(v, r.precision);
  }
  protected lines(t: Parameters<typeof tallyLines>[0], r: ItemRow) {
    return tallyLines(t, r.precision);
  }
  /** "packs", "kg": the unit the row's figures are in. */
  protected units(r: ItemRow) {
    return unitFor(2, r.unit);
  }
  /** The warehouse cell's second line: its barangay, and "Removed" for a removed warehouse whose stock still shows. */
  protected placeLine(w: ItemRow['warehouse']) {
    return [this.barangay()(w.barangay_id), w.active === false ? 'Removed' : ''].filter(Boolean).join(' · ');
  }
  protected open(r: ItemRow) {
    void this.router.navigate(tallyLink(r));
  }
  protected openWarehouse(id: string) {
    void this.router.navigate([this.base, 'warehouses', id]);
  }
}
