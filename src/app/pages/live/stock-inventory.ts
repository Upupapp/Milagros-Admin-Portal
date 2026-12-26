import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { ReliefApi } from '../../core/relief-api';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { STOCK_FILTERS, StockBook, stockFilterOf, unknownStockFilter, type StockQuery } from '../../core/relief-stock-table';
import { barangayName, bareBarangay } from '../../core/barangays';
import { TallyBook, matchesTally, tallyRows, warehousesHolding, type ItemRow } from '../../core/relief-stock-tally';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { ServerClock } from '../../core/server-clock';
import { Icon } from '../../core/ui';
import { OfficeAssignmentHint } from './office-hint';
import { ActionMenu } from './report-kit';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { STOCK_BASE } from './stock-list';
import { StockTallyList } from './stock-tally-list';
import { pageOf } from '../pager';

const plural = (n: number, one: string, many: string) => n.toLocaleString('en-PH') + ' ' + (n === 1 ? one : many);

/**
 * Relief & logistics › Inventory as a plain stock tally (Ella, 22 Dec 2026: "just a plain stock inventory that tallies
 * supplies and monitors what are handed out, where it is located"): one row per item per warehouse with what came in,
 * what was handed out and what is in stock, and one filter row (Search, Warehouse, Status, Refresh). Receive stock is the
 * one main button; the rest sit under More. The filters live in the address, so Back from a row returns to the same view
 * and older links (`?warehouse=…`, `?status=low`, `?level=low`) open the table filtered; `?lot=…` opens that batch.
 */
@Component({
  selector: 'app-relief-inventory',
  imports: [RouterLink, Icon, ReliefTabs, StockTallyList, OfficeAssignmentHint, ActionMenu],
  template: `
    @if (canView()) {
      <app-relief-tabs active="stock" [scope]="scoped() ? 'applied' : 'whole'">
        <!-- With no warehouse to receive into (none assigned, or none yet), Receive stock would lead nowhere. -->
        @if (ctx()?.capabilities?.receive_stock && places().length) {
          <a inBanner class="btn light" [routerLink]="[base, 'stock-receive']" [queryParams]="whereQuery()"
            ><app-icon name="download" [size]="16" />Receive stock</a
          >
        }
        <!-- Beginner-clear pass (Ella, 22 Dec 2026): one main button, Receive stock; the rest sit under More. -->
        @if (canCorrect() || canMove() || (catalogue() && places().length)) {
          <app-action-menu reliefAside class="end" label="More" icon="list">
            @if (canCorrect()) {
              <a [routerLink]="[base, 'stock-adjust']" [queryParams]="whereQuery()">Correct a count</a>
            }
            @if (canMove()) {
              <a [routerLink]="[base, 'stock-move']" [queryParams]="whereQuery()">Move stock</a>
            }
            @if (catalogue() && places().length) {
              <a [routerLink]="[base, 'warehouses']">Warehouses ({{ inUse().length }})</a>
              <a [routerLink]="[base, 'items']">Items ({{ ctx()!.items.length }})</a>
              <a [routerLink]="[base, 'warehouses']" [queryParams]="{ new: 1 }">New warehouse</a>
              <a [routerLink]="[base, 'items']" [queryParams]="{ new: 1 }">New item</a>
            }
          </app-action-menu>
        }
      </app-relief-tabs>
    }
    @if (!canView()) {
      <section class="rcard">
        <h2>Stock access unavailable</h2>
        <p>You need Relief &amp; logistics access (View) and this warehouse’s barangay. Ask the Super Admin.</p>
      </section>
    } @else if (book.error() && !book.readAt()) {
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
    } @else if (!places().length && ctx()!.unassigned) {
      <!-- Found with an office head on staging (22 Dec 2026): warehouses exist, but none is assigned to this person. -->
      <section class="rcard">
        <h2>You aren’t assigned to a warehouse yet</h2>
        <p>Ask the Super Admin.</p>
      </section>
    } @else if (!places().length) {
      <section class="rcard">
        <h2>No warehouses yet</h2>
        <p>@if (catalogue()) {Add one to start.} @else {Ask the Super Admin to add one.}</p>
        @if (catalogue()) {
          <div class="racts"><a class="btn primary" [routerLink]="[base, 'warehouses']" [queryParams]="{ new: 1 }">New warehouse</a></div>
        }
        <app-office-assignment-hint domain="relief" />
      </section>
    } @else {
      <!-- P3-7 (26 Dec 2026): a refresh that failed leaves the last list, and says from when it is. -->
      @if (book.error()) {
        <div class="rnote bad racts" role="alert">
          <span>{{ book.failure() }}</span><span class="sp"></span
          ><button type="button" class="btn small" [disabled]="book.loading()" (click)="refresh()">Try again</button>
        </div>
      }
      <section class="rcard tcard" aria-labelledby="stock-h">
        <div class="thead">
          <h2 id="stock-h">{{ countLine() }}</h2>
        </div>
        <!-- Matrix G N23.c: an address with a filter that doesn't exist says so instead of showing everything silently. -->
        @if (unknownFilter()) {
          <p class="rhint" role="status">That filter isn’t available, so every {{ unknownFilter() }} is shown.</p>
        }
        <div class="filters">
          <label class="srch"
            ><app-icon name="search" [size]="16" /><input
              type="search"
              maxlength="80"
              autocomplete="off"
              placeholder="Item or warehouse"
              aria-label="Search item or warehouse"
              [value]="query().q"
              (input)="setQuery({ q: $any($event.target).value })"
          /></label>
          <label class="fl"
            >Warehouse
            <select [value]="query().warehouse" (change)="setQuery({ warehouse: $any($event.target).value })">
              <option value="">All warehouses</option>
              @for (w of scopedPlaces(); track w.id) {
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
        <app-stock-tally-list
          [rows]="shown()"
          [tallies]="tally.states()"
          [(page)]="page"
          [barangay]="barangayOf"
          [ledger]="ledger()"
          [receiveInto]="!!ctx()?.capabilities?.receive_stock && catalogue()"
          caption="Stock by item and warehouse"
          [empty]="emptyWords()"
          (retry)="retry($event)"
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
  private readonly serverClock = inject(ServerClock);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly stockApi = inject(ReliefStockApi);
  readonly book = new StockBook(this.stockApi, inject(ReliefApi));
  /** Received and Handed out, counted from the stock record for the rows on screen, kept until the next read. */
  readonly tally = new TallyBook(this.stockApi);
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
  /** Move stock shows when the server lets this account move stock, on their own account. */
  readonly canMove = computed(() => !this.access.viewingAs() && !!this.ctx()?.capabilities.transfer_stock);
  /**
   * Matrix G M11: the barangay chosen at the top, while the barangays' names are known (a warehouse's barangay is read by
   * name); '' for every barangay, or when the names could not be read (the page then says it shows the whole town).
   */
  readonly scoped = computed(() => {
    const f = this.access.scopeFilter();
    return f !== 'ALL' && this.book.barangays().size ? bareBarangay(f).toLowerCase() : '';
  });
  private readonly inScope = (w: { barangay_id: string }) => {
    const b = this.scoped();
    return !b || bareBarangay(this.book.barangays().get(w.barangay_id) ?? '').toLowerCase() === b;
  };
  readonly rows = computed(() => this.allRows().filter((r) => this.inScope(r.warehouse)));
  /** Rows of every warehouse, whatever barangay is chosen: what tells "no warehouses yet" from "none in this barangay". */
  private readonly allRows = computed(() => tallyRows(this.ctx()?.warehouses ?? [], this.book.lots(), this.serverClock.near()));
  /** Received and Handed out need the stock record (the ledger). */
  readonly ledger = computed(() => !!this.ctx()?.capabilities.view_ledger);
  /** Remove warehouse (22 Dec 2026): the warehouses in use, which the full list's main view counts. */
  readonly inUse = computed(() => (this.ctx()?.warehouses ?? []).filter(warehouseInUse));
  /** The table's warehouses: those in use, and a removed one only while a batch of it still holds stock. */
  readonly places = computed(() => {
    const shown = new Set(this.allRows().map((r) => r.warehouse.id));
    return (this.ctx()?.warehouses ?? []).filter((w) => warehouseInUse(w) || shown.has(w.id));
  });
  /** The Warehouse filter's choices: the warehouses in the barangay chosen at the top. */
  readonly scopedPlaces = computed(() => this.places().filter((w) => this.inScope(w)));
  /** What an address asked for that doesn't exist: "status" or "warehouse"; '' when nothing (matrix G N23.c). */
  readonly unknownFilter = signal(
    unknownStockFilter(this.route.snapshot.queryParamMap?.get('status') ?? this.route.snapshot.queryParamMap?.get('level')) ? 'status' : '',
  );
  readonly emptyWords = computed(() => {
    const f = this.access.scopeFilter();
    if (this.filtered()) return 'Nothing matches these filters.';
    if (this.scoped() && !this.scopedPlaces().length)
      return 'No warehouse in ' + barangayName(f) + '. Choose every barangay at the top to see them all.';
    return 'No stock yet.';
  });
  readonly barangayOf = (id: string) => this.book.barangay(id);
  readonly shown = computed(() => {
    const q = this.query();
    // Reads the names so a search by barangay updates once they arrive.
    this.book.barangays();
    return this.rows().filter((r) => matchesTally(r, q, this.barangayOf, this.serverClock.near()));
  });
  /** The rows on the page shown: only these are counted from the stock record. */
  readonly onPage = computed(() => pageOf([...this.shown()], this.page()).rows);
  readonly filtered = computed(() => {
    const q = this.query();
    return !!q.q.trim() || !!q.warehouse || q.status !== 'all';
  });
  /**
   * The table's head says what it counts: "2 items in 3 warehouses" (the warehouses in use that hold something), or
   * "Showing 1 of 4" under a filter.
   */
  readonly countLine = computed(() => {
    const items = this.rows().filter((r) => r.kind === 'item'),
      kinds = new Set(items.map((r) => (r as ItemRow).item.id)).size,
      where = warehousesHolding(this.rows());
    if (this.filtered()) return 'Showing ' + this.shown().filter((r) => r.kind === 'item').length + ' of ' + items.length;
    if (!kinds) return 'No stock yet';
    return plural(kinds, 'item', 'items') + (where ? ' in ' + plural(where, 'warehouse', 'warehouses') : ', none in stock');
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
        this.tally.clear();
        if (view) void this.refresh();
      });
    });
    // The rows on screen are counted from the stock record (never inside a computed: counting writes the tally book).
    effect(() => {
      const rows = this.onPage(),
        on = this.ledger() && this.book.loaded() && !this.book.loading();
      if (on) untracked(() => this.tally.want(rows));
    });
    inject(DestroyRef).onDestroy(() => {
      this.book.clear();
      this.tally.clear();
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
    // The counts go with the list they were made from: a read that failed leaves both as they were.
    if (await this.book.load({}, this.controller.signal)) {
      this.tally.clear();
      if (this.ledger()) this.tally.want(this.onPage());
    }
    // A warehouse the person no longer has is not kept as a filter.
    const w = this.query().warehouse;
    if (w && this.ctx() && !this.places().some((x) => x.id === w)) {
      this.setQuery({ warehouse: '' });
      this.unknownFilter.set('warehouse');
    }
  }
  /**
   * Try again on a row that could not be counted: a read that failed is read again; a record that did not add up (stock
   * moved while it was read) needs the stock read again too.
   */
  retry(row: ItemRow) {
    const s = this.tally.states().get(row.key);
    if (s?.state === 'failed' && s.changed) void this.refresh();
    else this.tally.retry(row);
  }
  /** Changes the filters, starts at the first page and keeps them in the address (Back from a row returns to them). */
  setQuery(change: Partial<StockQuery>) {
    this.unknownFilter.set('');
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
