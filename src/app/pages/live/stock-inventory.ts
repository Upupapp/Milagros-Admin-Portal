import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { STOCK_FILTERS, StockBook, matchesStock, stockFilterOf, stockRows, type StockQuery } from '../../core/relief-stock-table';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { OfficeAssignmentHint } from './office-access';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { STOCK_BASE, StockList } from './stock-list';

const plural = (n: number, one: string, many: string) => n.toLocaleString('en-PH') + ' ' + (n === 1 ? one : many);

/**
 * Relief & logistics › Inventory as one master table (Ella, 22 Dec 2026; her "ok" to all four picks): every batch in
 * every warehouse the person works with, with one filter row (Search, Warehouse, Status, Refresh). The stock tasks stay
 * the banner's buttons; New warehouse and New item, and the full lists, sit at the right of the table's head for someone
 * who can manage the relief catalogue. The filters live in the address, so a batch's Back returns to the same view and
 * older links (`?warehouse=…`, `?level=low`) open the table filtered. No "Now giving" strip here (her pick 3).
 */
@Component({
  selector: 'app-relief-inventory',
  imports: [RouterLink, Icon, ReliefTabs, StockList, OfficeAssignmentHint],
  template: `
    @if (canView()) {
      <app-relief-tabs active="stock">
        @if (ctx()?.capabilities?.receive_stock) {
          <a inBanner class="btn light" [routerLink]="[base, 'stock-receive']" [queryParams]="whereQuery()"
            ><app-icon name="download" [size]="16" />Receive stock</a
          >
        }
        @if (canCorrect()) {
          <a inBanner class="btn ghost" [routerLink]="[base, 'stock-adjust']" [queryParams]="whereQuery()"
            ><app-icon name="edit" [size]="16" />Correct a count</a
          >
        }
        @if (canMove()) {
          <a inBanner class="btn ghost" [routerLink]="[base, 'stock-move']" [queryParams]="whereQuery()"
            ><app-icon name="arrow" [size]="16" />Move or set aside</a
          >
        }
      </app-relief-tabs>
    }
    @if (!canView()) {
      <section class="rcard">
        <h2>Stock access unavailable</h2>
        <p>You need Relief &amp; logistics access (View) and this warehouse’s barangay. Ask the Super Admin.</p>
      </section>
    } @else if (book.error()) {
      <div class="rnote bad racts" role="alert">
        <span>{{ book.error() }}</span><span class="sp"></span
        ><button type="button" class="btn small" [disabled]="book.loading()" (click)="refresh()">Try again</button>
      </div>
    } @else if (!book.loaded()) {
      <p class="rhint" role="status" aria-live="polite">Reading the stock…</p>
    } @else if (!ctx()) {
      <section class="rcard">
        <h2>Stock recording is not available yet</h2>
        <p>No balances or receipts are shown. Try again in a moment.</p>
        <div class="racts"><button type="button" class="btn" (click)="refresh()">Try again</button></div>
      </section>
    } @else if (!ctx()!.capabilities.view_inventory) {
      <section class="rcard">
        <h2>Inventory permission required</h2>
        <p>Your current access does not include the stock inventory.</p>
      </section>
    } @else if (!places().length) {
      <section class="rcard">
        <h2>No warehouses yet</h2>
        <p>Stock is kept per warehouse.@if (catalogue()) { Add your first warehouse, then the items you give out.}</p>
        @if (catalogue()) {
          <div class="racts"><a class="btn primary" [routerLink]="[base, 'warehouses']" [queryParams]="{ new: 1 }">New warehouse</a></div>
        }
        <app-office-assignment-hint domain="relief" />
      </section>
    } @else {
      <section class="rcard tcard" aria-labelledby="stock-h">
        <div class="thead">
          <h2 id="stock-h">{{ countLine() }}</h2>
          @if (catalogue()) {
            <!-- Review at 1017 px (22 Dec 2026): the links and buttons stay together on one line, never one left alone. -->
            <span class="tacts">
              <a class="rlink" [routerLink]="[base, 'warehouses']">All warehouses ({{ inUse().length }})</a>
              <a class="rlink" [routerLink]="[base, 'items']">All items ({{ ctx()!.items.length }})</a>
              <a class="btn small" [routerLink]="[base, 'warehouses']" [queryParams]="{ new: 1 }"><app-icon name="plus" [size]="14" />New warehouse</a>
              <a class="btn small" [routerLink]="[base, 'items']" [queryParams]="{ new: 1 }"><app-icon name="plus" [size]="14" />New item</a>
            </span>
          }
        </div>
        <div class="filters">
          <label class="srch"
            ><app-icon name="search" [size]="16" /><input
              type="search"
              maxlength="80"
              autocomplete="off"
              placeholder="Item, batch or warehouse"
              aria-label="Search item, batch or warehouse"
              [value]="query().q"
              (input)="setQuery({ q: $any($event.target).value })"
          /></label>
          <label class="fl"
            >Warehouse
            <select [value]="query().warehouse" (change)="setQuery({ warehouse: $any($event.target).value })">
              <option value="">All warehouses</option>
              @for (w of places(); track w.id) {
                <option [value]="w.id" [selected]="w.id === query().warehouse">{{ w.name }}{{ w.active === false ? ' (removed)' : '' }}</option>
              }
            </select></label
          >
          <label class="fl"
            >Status
            <select [value]="query().status" (change)="setQuery({ status: $any($event.target).value })">
              @for (f of filters; track f.key) {
                <option [value]="f.key" [selected]="f.key === query().status">{{ f.label }}</option>
              }
            </select></label
          >
          <button type="button" class="btn small" [disabled]="book.loading()" (click)="refresh()">
            <app-icon name="rotate" [size]="14" />{{ book.loading() ? 'Reading…' : 'Refresh' }}
          </button>
        </div>
        <app-stock-list
          [rows]="shown()"
          [(page)]="page"
          [barangay]="barangayOf"
          [receiveInto]="!!ctx()?.capabilities?.receive_stock && catalogue()"
          caption="Stock by batch"
          [empty]="filtered() ? 'No batch matches these filters.' : 'No stock yet.'"
        />
      </section>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .tcard { gap: var(--s-2); }
      .thead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
      .thead h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
      .thead .btn { display: inline-flex; align-items: center; gap: var(--s-1); white-space: nowrap; }
      .tacts { margin-left: auto; display: flex; flex-wrap: nowrap; align-items: center; gap: var(--s-2); white-space: nowrap; }
      .racts .sp { flex: 1 1 auto; }
      /* Search, Warehouse, Status and Refresh share one line at a 1017 px window: the search box takes what is left. */
      .filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); min-width: 0; }
      .srch { flex: 1 1 8rem; max-width: 18rem; min-width: 8rem; display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm);
        padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--muted); }
      .srch input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--fs-sm); color: var(--ink); }
      .srch input:focus { outline: none; }
      .srch:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
      .fl { display: inline-flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; }
      .fl select { max-width: 11rem; font-weight: 500; text-overflow: ellipsis; }
      .filters .btn { display: inline-flex; align-items: center; gap: var(--s-1); white-space: nowrap; }
    `,
  ],
})
export class ReliefInventoryPage {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly book = new StockBook(inject(ReliefStockApi), inject(ReliefApi));
  protected readonly base = STOCK_BASE;
  protected readonly filters = STOCK_FILTERS;
  readonly ctx = this.book.context;
  readonly query = signal<StockQuery>(this.fromAddress());
  readonly page = signal(0);
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  /** New warehouse, New item and the full lists: only for someone who can add and change them. */
  readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  /** Correct a count needs Adjust stock on a warehouse they are assigned to (plan B6). */
  readonly canCorrect = computed(
    () => !!this.ctx()?.capabilities.adjust_stock && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Adjust stock'),
  );
  /** Move or set aside shows when the server offers either to this account, on their own account. */
  readonly canMove = computed(() => {
    const c = this.ctx()?.capabilities;
    return !this.access.viewingAs() && !!(c?.transfer_stock || c?.quarantine_stock);
  });
  readonly rows = computed(() => stockRows(this.ctx()?.warehouses ?? [], this.book.lots()));
  /** Remove warehouse (22 Dec 2026): the warehouses in use, which the full list's main view counts. */
  readonly inUse = computed(() => (this.ctx()?.warehouses ?? []).filter(warehouseInUse));
  /** The table's warehouses: those in use, and a removed one only while a batch of it still holds stock. */
  readonly places = computed(() => {
    const shown = new Set(this.rows().map((r) => r.warehouse.id));
    return (this.ctx()?.warehouses ?? []).filter((w) => warehouseInUse(w) || shown.has(w.id));
  });
  readonly barangayOf = (id: string) => this.book.barangay(id);
  readonly shown = computed(() => {
    const q = this.query();
    // Reads the names so a search by barangay updates once they arrive.
    this.book.barangays();
    return this.rows().filter((r) => matchesStock(r, q, this.barangayOf));
  });
  readonly filtered = computed(() => {
    const q = this.query();
    return !!q.q.trim() || !!q.warehouse || q.status !== 'all';
  });
  /** The table's head: "24 batches in 3 warehouses", or "6 of 24 batches" under a filter. */
  readonly countLine = computed(() => {
    const lots = this.rows().filter((r) => r.kind === 'lot').length,
      shown = this.shown().filter((r) => r.kind === 'lot').length;
    if (this.filtered()) return shown + ' of ' + plural(lots, 'batch', 'batches');
    return plural(lots, 'batch', 'batches') + ' in ' + plural(this.places().length, 'warehouse', 'warehouses');
  });
  /** The banner's tasks open on the warehouse the table is filtered to. */
  readonly whereQuery = computed(() => (this.query().warehouse ? { warehouse: this.query().warehouse } : {}));
  private controller: AbortController | null = null;

  constructor() {
    // An older address that named a batch (`?lot=…`) opens the batch's own page.
    const lot = this.route.snapshot.queryParamMap?.get('lot');
    if (lot) void this.router.navigate([this.base, 'inventory', lot], { replaceUrl: true }).catch(() => undefined);
    effect(() => {
      JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]);
      const view = this.canView();
      untracked(() => {
        this.book.clear();
        if (view) void this.refresh();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.book.clear();
      this.controller?.abort();
    });
  }
  private fromAddress(): StockQuery {
    const q = this.route.snapshot.queryParamMap;
    return {
      q: q?.get('q') ?? '',
      warehouse: q?.get('warehouse') ?? '',
      status: stockFilterOf(q?.get('status') ?? q?.get('level')),
    };
  }
  async refresh() {
    this.controller?.abort();
    this.controller = new AbortController();
    await this.book.load({}, this.controller.signal);
    // A warehouse the person no longer has is not kept as a filter.
    const w = this.query().warehouse;
    if (w && this.ctx() && !this.places().some((x) => x.id === w)) this.setQuery({ warehouse: '' });
  }
  /** Changes the filters, starts at the first page and keeps them in the address (Back from a batch returns to them). */
  setQuery(change: Partial<StockQuery>) {
    const next = { ...this.query(), ...change };
    next.status = stockFilterOf(next.status);
    this.query.set(next);
    this.page.set(0);
    const queryParams = {
      ...(next.q.trim() ? { q: next.q.trim() } : {}),
      ...(next.warehouse ? { warehouse: next.warehouse } : {}),
      ...(next.status !== 'all' ? { status: next.status } : {}),
    };
    void this.router.navigate([this.base, 'inventory'], { queryParams, replaceUrl: true }).catch(() => undefined);
  }
}
