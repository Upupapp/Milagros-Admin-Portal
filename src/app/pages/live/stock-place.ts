import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { barangayName } from '../../core/barangays';
import { ReliefApi, type ReliefItem, type ReliefWarehouse } from '../../core/relief-api';
import { reliefCatalogueShown, seesAllRelief } from '../../core/relief-catalogue-access';
import { qtyUnit } from '../../core/relief-qty';
import { ReliefStockApi } from '../../core/relief-stock-api';
import { StockBook, categoryText, stockRows, unitText } from '../../core/relief-stock-table';
import { ServerClock } from '../../core/server-clock';
import {
  BROUGHT_BACK_TEXT,
  HOLDS_STOCK_TEXT,
  REMOVED_TEXT,
  REMOVE_WAREHOUSE_TEXT,
  lotHoldsStock,
  warehouseActiveEdit,
  warehouseActiveError,
  warehouseHoldsStock,
} from '../../core/relief-warehouse-remove';
import { DidNote } from '../../core/did-note';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { NotHere } from '../not-here';
import { ConfirmDialog } from './live-bits';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { STOCK_BASE, StockList } from './stock-list';

const plural = (n: number, one: string, many: string) => n.toLocaleString('en-PH') + ' ' + (n === 1 ? one : many);

/**
 * A warehouse's or an item's own page (master table, Ella, 22 Dec 2026), opened from a batch's page or a "No stock yet"
 * row: its facts beside its stock. A warehouse's page lists the batches it keeps, with Receive stock into it; an item's
 * page lists where it is kept. Edit opens the list page's form for someone who can manage the relief catalogue, and an
 * empty warehouse can be removed (archived) here and brought back (Remove warehouse, Ella, 22 Dec 2026).
 */
@Component({
  selector: 'app-stock-place',
  imports: [RouterLink, Icon, BackLink, NotHere, ReliefTabs, StockList, ConfirmDialog, DidNote],
  template: `
    @if (canView()) {
      <app-relief-tabs scope="none" active="stock" />
    }
    <header class="rhead">
      <a class="rlink" [appBackLink]="[base, 'inventory']" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Inventory') }}</a>
      <h2>{{ name() || (kind === 'warehouse' ? 'Warehouse' : 'Item') }}</h2>
      @if (summary() && !active()) {
        <span class="pill plain tone-slate">{{ kind === 'warehouse' ? 'Removed' : 'Not in use' }}</span>
      }
    </header>
    @if (!canView()) {
      <section class="rcard">
        <h2>Stock access unavailable</h2>
        <p>You need Relief &amp; logistics access (View). Ask the Super Admin.</p>
      </section>
    } @else if (book.error() && !book.readAt()) {
      <div class="rnote bad racts" role="alert">
        <span>{{ book.error() }}</span><span class="sp"></span
        ><button type="button" class="btn small" [disabled]="book.loading()" (click)="load()">Try again</button>
      </div>
    } @else if (!book.loaded()) {
      <p class="rhint" role="status" aria-live="polite">Reading…</p>
    } @else if (!summary()) {
      <app-not-here [what]="kind" [to]="[base, 'inventory']" label="Back to Inventory" />
    } @else {
      <div class="pgrid">
        <!-- P3-7 (26 Dec 2026): what was read stays after a failed read, with its time. -->
        @if (book.error()) {
          <div class="rnote bad racts" role="alert">
            <span>{{ book.failure() }}</span><span class="sp"></span
            ><button type="button" class="btn small" [disabled]="book.loading()" (click)="load()">Try again</button>
          </div>
        }
        @if (done()) {
          <p [appDidNote]="done()" role="status">{{ done() }}</p>
        }
        @if (error()) {
          <p class="rnote bad" role="alert">{{ error() }}</p>
        }
        <section class="rcard facts" aria-labelledby="facts-h">
          <h2 id="facts-h">Details</h2>
          <dl class="rrows">
            @if (kind === 'warehouse') {
              @if (barangayLong(); as b) {
                <div>
                  <dt>Barangay</dt>
                  <dd>{{ b }}</dd>
                </div>
              }
              @if (warehouse()?.address; as a) {
                <div>
                  <dt>Address</dt>
                  <dd>{{ a }}</dd>
                </div>
              }
              @if (warehouse()?.description; as d) {
                <div>
                  <dt>About</dt>
                  <dd>{{ d }}</dd>
                </div>
              }
              <div>
                <dt>Holds</dt>
                <dd>{{ plural(lotCount(), 'batch', 'batches') }}</dd>
              </div>
            } @else {
              <div>
                <dt>Counted in</dt>
                <dd>{{ unitLine() }}</dd>
              </div>
              @if (category(); as c) {
                <div>
                  <dt>Category</dt>
                  <dd>{{ c }}</dd>
                </div>
              }
              @if (item(); as i) {
                <div>
                  <dt>Low-stock level</dt>
                  <dd>{{ qty(i.low_buffer) }}</dd>
                </div>
              }
              <div>
                <dt>Kept in</dt>
                <dd>{{ ownOnly() && !places() ? 'None of your warehouses' : plural(places(), 'warehouse', 'warehouses') }}</dd>
              </div>
            }
          </dl>
          @if (catalogue()) {
            <div class="racts rfoot">
              <a class="btn" [routerLink]="[base, kind === 'warehouse' ? 'warehouses' : 'items']" [queryParams]="{ edit: id }"
                ><app-icon name="edit" [size]="16" />Edit</a
              >
              <!-- Remove warehouse (Ella, 22 Dec 2026): an empty warehouse is removed (archived) after a confirm, and brought back. -->
              @if (canRemove()) {
                <button type="button" class="btn" [disabled]="saving()" (click)="confirming.set(true)">
                  <app-icon name="trash" [size]="16" />Remove warehouse
                </button>
              } @else if (canBringBack()) {
                <button type="button" class="btn" [disabled]="saving()" (click)="setActive(true)">{{ saving() ? 'Saving…' : 'Bring back' }}</button>
              }
            </div>
          }
          @if (kind === 'warehouse' && summary()) {
            @if (!active()) {
              @if (!done()) {
                <p class="rnote line" role="note">{{ removedText }}</p>
              }
            } @else if (catalogue() && holdsStock()) {
              <p class="rnote line">
                {{ holdsText }}
                @if (canMoveOut()) {
                  <a class="rlink" [routerLink]="[base, 'stock-move']" [queryParams]="{ warehouse: id }">Move stock</a>
                }
              </p>
            }
          }
        </section>
        <section class="rcard tcard" aria-labelledby="stock-h">
          <h2 id="stock-h">{{ kind === 'warehouse' ? 'Its stock' : 'Where it is kept' }}</h2>
          <app-stock-list
            [rows]="rows()"
            [(page)]="page"
            [hide]="kind"
            [barangay]="barangayOf"
            [caption]="kind === 'warehouse' ? 'Batches in this warehouse' : 'Batches of this item'"
            [empty]="kind === 'warehouse' ? 'No stock in this warehouse yet.' : ownOnly() ? 'No stock of this item in your warehouses yet.' : 'No stock of this item yet.'"
          />
          <!-- Owner, 22 Dec 2026 ("no dead space"): the stock's own button closes the stock card, at its bottom. -->
          @if (canReceive()) {
            <div class="racts rfoot">
              <a class="btn primary" [routerLink]="[base, 'stock-receive']" [queryParams]="kind === 'warehouse' ? { warehouse: id } : { item: id }"
                ><app-icon name="download" [size]="16" />{{ kind === 'warehouse' ? 'Receive stock into it' : 'Receive stock of it' }}</a
              >
            </div>
          }
        </section>
      </div>
    }
    @if (confirming() && warehouse(); as w) {
      <app-confirm-dialog
        [title]="'Remove ' + w.name + '?'"
        confirmLabel="Remove"
        [danger]="true"
        [busy]="saving()"
        (confirm)="setActive(false)"
        (cancel)="confirming.set(false)"
      >
        <p>{{ removeText }}</p>
      </app-confirm-dialog>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      /* Owner, 22 Dec 2026 ("no dead space"): the few facts run across one short strip with Edit at its right, and the
         stock takes the full width below, so the table stays a table and no card stretches beside a taller one. */
      .pgrid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-3); }
      .tcard { gap: var(--s-2); }
      .facts { flex-direction: row; flex-wrap: wrap; align-items: flex-end; column-gap: var(--s-5); }
      .facts h2 { flex: 0 0 100%; }
      .facts .rrows { flex: 1 1 auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--s-2) var(--s-5); }
      .facts .rrows > div { display: flex; flex-direction: column; gap: var(--s-0); padding: 0; border-top: 0; }
      .facts .rfoot { margin: 0 0 0 auto; padding-top: 0; border-top: 0; }
      .facts .line { flex: 0 0 100%; }
    `,
  ],
})
export class StockPlacePage {
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  /** D2 (25 Dec 2026): only the Super Admin is sent every warehouse; anyone else's list may leave some out. */
  protected readonly ownOnly = computed(() => !seesAllRelief(this.access));
  private readonly config = inject(API_CONFIG);
  private readonly relief = inject(ReliefApi);
  private readonly route = inject(ActivatedRoute);
  private readonly stockApi = inject(ReliefStockApi);
  private readonly serverClock = inject(ServerClock);
  readonly book = new StockBook(this.stockApi, this.relief);
  protected readonly base = STOCK_BASE;
  protected readonly plural = plural;
  readonly kind: 'warehouse' | 'item' = this.route.snapshot.data?.['kind'] === 'item' ? 'item' : 'warehouse';
  readonly id = this.route.snapshot.paramMap?.get('id') ?? '';
  readonly warehouse = signal<ReliefWarehouse | null>(null);
  readonly item = signal<ReliefItem | null>(null);
  readonly page = signal(0);
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly catalogue = computed(() => reliefCatalogueShown(this.access, this.config));
  readonly canReceive = computed(() => !!this.book.context()?.capabilities.receive_stock && this.active());
  /** The warehouse or item as the stock context lists it: only one the person works with opens. */
  readonly summary = computed(() => {
    const c = this.book.context();
    return (this.kind === 'warehouse' ? c?.warehouses : c?.items)?.find((x) => x.id === this.id) ?? null;
  });
  readonly name = computed(() => this.summary()?.name ?? '');
  readonly active = computed(() => {
    const s = this.summary();
    return !!s && ('active' in s ? s.active : (this.warehouse()?.active ?? true));
  });
  /** A warehouse's batches, or an item's in every warehouse the person works with. */
  readonly rows = computed(() =>
    stockRows(
      [],
      this.book.lots().filter((l) => (this.kind === 'warehouse' ? l.warehouse.id : l.item.id) === this.id),
      this.serverClock.near(),
    ),
  );
  readonly lotCount = computed(() => this.rows().length);
  protected readonly removeText = REMOVE_WAREHOUSE_TEXT;
  protected readonly holdsText = HOLDS_STOCK_TEXT;
  protected readonly removedText = REMOVED_TEXT;
  /** Remove warehouse: the confirm is open, the change is being sent, and what it did or why it failed. */
  readonly confirming = signal(false);
  readonly saving = signal(false);
  readonly done = signal('');
  readonly error = signal('');
  /** A batch of this warehouse with goods on hand or held: then it is not offered for removal. */
  readonly holdsStock = computed(() => this.book.lots().some((l) => l.warehouse.id === this.id && lotHoldsStock(l)));
  /** Remove needs the warehouse's own record (its version) and its stock read, so an emptiness never read is not assumed. */
  readonly canRemove = computed(
    () =>
      this.kind === 'warehouse' &&
      this.catalogue() &&
      !!this.warehouse() &&
      this.active() &&
      !!this.book.context()?.capabilities.view_inventory &&
      !this.holdsStock(),
  );
  readonly canBringBack = computed(() => this.kind === 'warehouse' && this.catalogue() && !!this.warehouse() && !this.active());
  /** The way to empty it: Move stock, for someone who can move stock on their own account. */
  readonly canMoveOut = computed(() => !!this.book.context()?.capabilities.transfer_stock && !this.access.viewingAs());
  readonly places = computed(() => new Set(this.rows().map((r) => r.warehouse.id)).size);
  readonly barangayOf = (id: string) => this.book.barangay(id);
  readonly barangayLong = computed(() => {
    const s = this.summary(),
      name = s && 'barangay_id' in s ? this.book.barangays().get(s.barangay_id) : '';
    return name ? barangayName(name) : '';
  });
  readonly category = computed(() => categoryText(this.item()?.category));
  readonly unitLine = computed(() => {
    const s = this.summary();
    return s && 'unit_code' in s ? unitText(s.unit_code, s.precision) : '';
  });
  private controller: AbortController | null = null;
  private epoch = 0;

  constructor() {
    effect(() => {
      JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]);
      const view = this.canView();
      untracked(() => {
        this.stop();
        if (view) void this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }
  private stop() {
    this.epoch++;
    this.controller?.abort();
    this.book.clear();
    this.warehouse.set(null);
    this.item.set(null);
    this.confirming.set(false);
    this.saving.set(false);
    this.done.set('');
    this.error.set('');
  }
  qty(v: string) {
    const s = this.summary();
    return s && 'unit_code' in s ? qtyUnit(v, s.unit_code) : v;
  }
  async load() {
    this.controller?.abort();
    this.controller = new AbortController();
    const epoch = this.epoch,
      signal = this.controller.signal;
    const facts =
      this.kind === 'warehouse'
        ? this.relief.warehouse(this.id, signal).then((w) => epoch === this.epoch && w.id === this.id && this.warehouse.set(w))
        : this.relief.item(this.id, signal).then((i) => epoch === this.epoch && i.id === this.id && this.item.set(i));
    // The page stands without the record's own facts (address, category, low-stock level).
    await Promise.all([
      this.book.load(this.kind === 'warehouse' ? { warehouse: this.id } : { item: this.id }, signal),
      facts.catch(() => undefined),
    ]);
  }
  /**
   * Removes the warehouse (archives it, `active: false`) or brings it back, at the version read, every other field as it
   * is. Removing first reads its stock again: a warehouse that took in stock since the page was read is not removed. Any
   * refusal reads the page again, so it shows what is saved now.
   */
  async setActive(active: boolean) {
    const w = this.warehouse();
    if (!w || this.saving() || !this.catalogue()) return;
    const epoch = this.epoch;
    this.saving.set(true);
    this.error.set('');
    this.done.set('');
    try {
      if (!active && (await warehouseHoldsStock(this.stockApi, w.id))) {
        if (epoch !== this.epoch) return;
        this.confirming.set(false);
        this.error.set(HOLDS_STOCK_TEXT);
        void this.load();
        return;
      }
      const saved = await this.relief.editWarehouse(w.id, warehouseActiveEdit(w, active));
      if (epoch !== this.epoch) return;
      this.warehouse.set(saved);
      this.book.context.update(
        (c) =>
          c && {
            ...c,
            warehouses: c.warehouses.map((x) => (x.id === saved.id ? { ...x, version: saved.version, active: saved.active } : x)),
          },
      );
      this.confirming.set(false);
      this.done.set(active ? BROUGHT_BACK_TEXT : REMOVED_TEXT + ' You can bring it back here.');
      this.toasts.success(saved.name + (active ? ' is back in use.' : ' is removed. You can bring it back here.'));
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.confirming.set(false);
      this.error.set(warehouseActiveError(e));
      void this.load();
    } finally {
      if (epoch === this.epoch) this.saving.set(false);
    }
  }
}
