import { SavedCard } from '../saved-card';
import { DidNote } from '../../core/did-note';
import { plainQty, unitFor } from '../../core/relief-qty';
import { batchName } from '../../core/relief-batch-name';
import { Component, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { API_CONFIG } from '../../core/api-config';
import { reliefCatalogueShown } from '../../core/relief-catalogue-access';
import { reliefStageB } from '../../core/relief-api';
import { STOCK_STATUS, StockStatus, stockStatus } from '../../core/relief-stock-status';
import { ApiError, describeError } from '../../core/api-client';
import type { FieldLabels } from '../../core/api-client';
import { reliefLocalTime, reliefNowToMinute, reliefTimeFromPHT } from '../../core/relief-time';
import {
  ReliefStockApi,
  InventoryContext,
  StockLot,
  LedgerEntry,
  StockOutcome,
  DeclareOpening,
  ReceiveStock,
  exactDecimalValid,
  exactDecimalEquivalent,
} from '../../core/relief-stock-api';
import { OfficeAssignmentHint } from './office-access';
import { revealAlert } from '../reveal-alert';
import { plainKey } from '../../core/plain-words';
import { dateTime, fmtDate } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { StockHistory } from './stock-history';
import { Pager, pageOf } from '../pager';

type Input = {
  quantity: string;
  source: string;
  provider: string;
  reference: string;
  reason: string;
  occurred_at: string;
  confirmed: boolean;
};
type Pending = {
  schema: 1;
  actor: string;
  lot: string;
  kind: 'opening' | 'receive';
  binding: { item_id: string; warehouse_id: string; unit_code: string; precision: number };
  body: DeclareOpening | ReceiveStock;
};
const text = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
const revision = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
/** A damaged/old marker never becomes a new command or an executable partial body. */
function validStockPending(value: unknown, actor: string): value is Pending {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<Pending>,
    b = p.body,
    u = p.binding,
    f = b?.fields;
  if (p.schema !== 1 || p.actor !== actor || !text(p.lot, 200) || !['opening', 'receive'].includes(p.kind ?? '') || !b || !u || !f)
    return false;
  if (
    !text(b.client_uuid, 100) ||
    !revision(b.expected_version) ||
    !revision(b.expected_item_version) ||
    !text(u.item_id, 200) ||
    !text(u.warehouse_id, 200) ||
    !text(u.unit_code, 100)
  )
    return false;
  if (
    !exactDecimalValid(f.quantity, u.precision, p.kind === 'opening') ||
    !text(f.source, 2000) ||
    !f.source.trim() ||
    typeof f.reason !== 'string' ||
    f.reason.length > 2000 ||
    !text(f.occurred_at, 40) ||
    !Number.isFinite(Date.parse(f.occurred_at))
  )
    return false;
  if (p.kind === 'opening') return !!f.reason.trim() && Object.keys(f).sort().join(',') === 'occurred_at,quantity,reason,source';
  const receive = f as ReceiveStock['fields'];
  return (
    receive.damaged === '0' &&
    receive.condition === 'usable' &&
    text(receive.provider, 500) &&
    !!receive.provider.trim() &&
    receive.follow_up === '' &&
    (receive.reference === undefined || text(receive.reference, 120)) &&
    Object.keys(f)
      .filter((k) => k !== 'reference')
      .sort()
      .join(',') === 'condition,damaged,follow_up,occurred_at,provider,quantity,reason,source'
  );
}
/** The form's labels by the server's field path, so a refused save names the field (Final-QA L-3). */
const STOCK_LABELS: FieldLabels = {
  '/fields/quantity': 'Quantity',
  '/fields/occurred_at': 'Count or receipt time',
  '/fields/source': 'Delivery proof',
  '/fields/provider': 'Supplier or donor',
  '/fields/reference': 'Receipt or PO number',
  '/fields/reason': 'Reason',
};
const blank = (): Input => ({ quantity: '', source: '', provider: '', reference: '', reason: '', occurred_at: '', confirmed: false });

@Component({
  selector: 'app-relief-stock',
  imports: [DidNote, FormsModule, RouterLink, OfficeAssignmentHint, Icon, ReliefTabs, StockHistory, SavedCard, Pager],
  templateUrl: './relief-stock.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    RELIEF_STYLES,
    // Buttons and fields are the size of every relief page's (36 px), not vulnerability.css's taller ones.
    `:host .btn{min-height:var(--ctl)}
    code{overflow-wrap:anywhere}
    .stockgrid{grid-template-columns:minmax(0,1fr) minmax(20rem,24rem);align-items:stretch}.tcard td.num,.tcard td.nw{white-space:nowrap}.stockgrid.solo{grid-template-columns:minmax(0,1fr)}
    @media (max-width:1100px){.stockgrid{grid-template-columns:minmax(0,1fr)}}
    .tcard{padding:var(--s-4) var(--s-4) var(--s-3);gap:var(--s-2)}.tcard>.scroll-x{margin:0 calc(-1 * var(--s-4))}
    .intobatch{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-50);font-size:var(--fs-sm);color:var(--text)}.intobatch b{font-weight:500;color:var(--ink)}
    .filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:var(--s-2)}.filters .wh{flex:1 1 14rem;max-width:20rem}.filters .it{flex:1 1 10rem;max-width:13rem}.filters .lv{flex:0 1 10rem}
    .filters .rfield select{min-height:var(--ctl);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.filters .btn{min-height:var(--ctl)}
    table{min-width:34rem}th,td{padding:var(--s-2) var(--s-2);text-align:left;vertical-align:middle;font-size:var(--fs-sm);color:var(--text)}
    th:first-child,td:first-child{padding-left:var(--s-4)}th:last-child,td:last-child{padding-right:var(--s-4)}
    thead th{font-size:var(--fs-xs);font-weight:500;color:var(--muted);padding-top:var(--s-1)}
    tbody tr{border-top:1px solid var(--line)}.num{font-variant-numeric:tabular-nums;color:var(--ink)}
    tr.lot{cursor:pointer}tr.lot:hover{background:var(--paper)}tr.lot.on{background:var(--brand-50);box-shadow:inset 3px 0 0 var(--brand)}
    tbody th{display:table-cell;width:32%}.rowbtn{white-space:nowrap}tbody th .rmono{display:block;color:var(--muted)}
    .rowbtn{padding:0;border:0;background:none;font:inherit;font-size:var(--fs-sm);font-weight:500;color:var(--ink);text-align:left;cursor:pointer}
    tr.lot.on .rowbtn{color:var(--brand-700)}.rowbtn:disabled{cursor:not-allowed}
    tr.exp{border-top:0;background:var(--brand-50)}tr.exp td{padding-top:0}
    .expin{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-3) var(--s-5);padding-left:var(--s-1)}.expkv{display:flex;gap:var(--s-5);margin:0}.expkv dt{font-size:var(--fs-xs);color:var(--muted)}.expkv dd{margin:0;white-space:nowrap;font-size:var(--fs-md);font-weight:500;color:var(--ink)}.expkv small{font-size:var(--fs-xs);font-weight:400;color:var(--muted)}
    .expnote{flex:1 1 12rem;display:flex;flex-direction:column;gap:var(--s-0);min-width:0}.expnote p{margin:0}
    .expacts{display:flex;flex-wrap:wrap;gap:var(--s-2)}
    .goldtx{color:var(--gold-800);font-size:var(--fs-sm)}
    .empty{color:var(--muted)}
    .rkv.four{grid-template-columns:repeat(4,minmax(0,1fr))}@media (max-width:640px){.rkv.four{grid-template-columns:repeat(2,minmax(0,1fr))}}
    .rnote h3{margin:0 0 var(--s-1);font-size:var(--fs-sm);font-weight:600;color:inherit}.rnote p{margin:0}.rnote{display:flex;flex-direction:column;gap:var(--s-1)}
    .move{padding:var(--s-3) 0;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:var(--s-1)}.move p{margin:0}
    .check{display:flex;gap:var(--s-2);align-items:flex-start;font-size:var(--fs-sm)}`,
  ],
})
export class ReliefStockPage {
  readonly api = inject(ReliefStockApi);
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  readonly view = this.route.snapshot.data['view'] as string;
  /** 15 Dec 2026: each page's title is its tab's or row's name, so the Ledger tab opens "Ledger", not "Item movement ledger". */
  readonly title = this.view === 'inventory' ? 'Stock inventory' : this.view === 'stock-ledger' ? 'Ledger' : 'Receive stock';
  readonly context = signal<InventoryContext | null>(null);
  readonly warehouse = signal('');
  readonly item = signal('');
  readonly lots = signal<StockLot[]>([]);
  readonly cursor = signal<string | null>(null);
  /** Relief plan B5 (18 Dec 2026): "Low" shows only the batches below their low-stock line (the Overview's Low stock opens it). */
  readonly level = signal<'all' | 'low' | Exclude<StockStatus, 'available' | 'low'>>('all');
  /** The batches the Level filter keeps, ten to a page (plan 8.4: `app-pager`, not "Load more batches"). */
  readonly shownLots = computed(() => {
    const level = this.level();
    // Low keeps every batch below its line (an empty one too), as the Overview's Low stock counts them.
    if (level === 'low') return this.lots().filter((l) => l.balance.low_stock === true);
    return level === 'all' ? this.lots() : this.lots().filter((l) => stockStatus(l) === level);
  });
  /** One word per batch (redesign brief, 21 Dec 2026): Available, Low, Out, Uncounted, Quarantined, Expired. */
  readonly status = (l: StockLot) => STOCK_STATUS[stockStatus(l)];
  readonly lotPage = signal(0);
  readonly pageLots = computed(() => pageOf(this.shownLots(), this.lotPage()).rows);
  /** Plan B6: Correct a count only for someone with Adjust stock on a warehouse they are assigned to. */
  readonly canCorrect = computed(
    () => !!this.context()?.capabilities.adjust_stock && can(this.access.current(), 'sakuna', 'Relief & logistics', 'Adjust stock'),
  );
  readonly selected = signal<StockLot | null>(null);
  readonly latest = signal<StockLot | null>(null);
  readonly entries = signal<LedgerEntry[]>([]);
  readonly ledgerCursor = signal<string | null>(null);
  readonly input = signal<Input>(blank());
  readonly mode = signal<'receive' | 'opening'>('receive');
  readonly outcome = signal<StockOutcome | null>(null);
  readonly pending = signal<Pending | null>(null);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly ledgerError = signal('');
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly checked = signal('');
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  /** The warehouses, items & cycles card shows only to someone who can edit them: `core/relief-catalogue-access.ts`. */
  readonly catalogueShown = computed(() => reliefCatalogueShown(this.access, this.config));
  /** Relief stage B: the receipt number shows only once the server takes it. */
  readonly stageB = computed(() => reliefStageB(this.context()?.capabilities as Partial<Record<string, boolean>> | undefined));
  /** Relief stage B: Move or set aside shows when the server offers either to this account (an older server offers neither). */
  readonly canMove = computed(() => {
    const c = this.context()?.capabilities;
    return !this.access.viewingAs() && !!(c?.transfer_stock || c?.quarantine_stock);
  });
  /** A new system: no warehouse yet, and this person can add one (in Warehouses & items, which then fills the page). */
  readonly noWarehouseYet = computed(
    () => this.view === 'inventory' && this.catalogueShown() && !!this.context() && !this.context()!.warehouses.length,
  );
  readonly canWrite = computed(
    () =>
      !this.access.viewingAs() &&
      !!this.context() &&
      (this.mode() === 'opening' ? this.context()!.capabilities.declare_opening : this.context()!.capabilities.receive_stock),
  );
  readonly locked = computed(() => this.writing() || !!this.pending() || this.conflict());
  private epoch = 0;
  private controller: AbortController | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** After a refused save the person is correcting what they confirmed, so the confirmation stays (Final-QA L-3). */
  private keepConfirmed = false;
  readonly localTime = (iso: string) => reliefLocalTime(iso).slice(0, 16); // whole minutes, as on New operation
  readonly plain = plainKey;
  readonly when = dateTime;
  constructor() {
    effect(() => {
      this.actor();
      this.canView();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }
  link(view: string) {
    return ['/sakuna/relief-and-logistics', view];
  }
  expiry(l: StockLot) {
    // A date as the portal writes dates (Manila), not the server's 2027-03-31.
    return l.expiry_kind === 'known' && l.expires_on
      ? fmtDate(l.expires_on + 'T00:00:00+08:00')
      : l.expiry_kind === 'not_applicable'
        ? 'Not applicable'
        : 'Unknown';
  }
  /** A row of the table: on the inventory view it opens in place (a second press closes it); elsewhere it selects the batch. */
  pick(id: string) {
    if (this.locked() || this.busy()) return;
    if (this.view === 'inventory' && this.selected()?.lot_id === id) {
      this.selected.set(null);
      return;
    }
    void this.choose(id);
  }
  /** A batch's code as staff say it: `core/relief-batch-name.ts`. */
  readonly batchName = batchName;
  /** Review run 3 (19 Dec 2026): "100 packs", "1 pack"; measures stay as they are. */
  readonly unitFor = unitFor;
  quantity(value: string | null) {
    return value === null ? 'Not counted' : plainQty(value);
  }
  /** Flow 3 (14 Dec 2026): a count before a batch's first count, in the stock history: "not counted yet", not "Unknown". */
  was(value: string | null) {
    return value === null ? 'not counted yet' : plainQty(value);
  }
  reason(code: string) {
    return (
      (
        {
          OPENING_UNKNOWN: 'No starting count yet',
          ACTION_REQUIRED: 'You need the stock permission for this. Ask the Super Admin.',
          REFERENCE_INACTIVE: 'Item or warehouse is inactive',
          UNIT_CHANGED: 'The item changed. Refresh and check it.',
          EXPIRY_UNKNOWN: 'Expiry needs clarification',
          EXPIRED: 'Batch has expired',
          RECORDING_UNAVAILABLE: 'Stock recording service is unavailable',
        } as Record<string, string>
      )[code] ?? 'Not available for this batch right now. Refresh and try again.'
    );
  }
  private storageKey() {
    return (
      'milagros.stock.pending.v1:' + encodeURIComponent(this.config.baseUrl ?? 'unconfigured') + ':' + encodeURIComponent(this.actor())
    );
  }
  private reset() {
    this.keepConfirmed = false;
    this.epoch++;
    this.controller?.abort();
    this.controller = new AbortController();
    this.context.set(null);
    this.lots.set([]);
    this.selected.set(null);
    this.latest.set(null);
    this.entries.set([]);
    this.warehouse.set('');
    this.item.set('');
    this.input.set(blank());
    this.outcome.set(null);
    this.pending.set(null);
    this.error.set('');
    this.notice.set('');
    this.ledgerError.set('');
    this.cursor.set(null);
    this.ledgerCursor.set(null);
    this.checked.set('');
    this.conflict.set(false);
    this.busy.set(false);
    this.writing.set(false);
    this.storageError.set(false);
    if (!this.canView()) return;
    try {
      const text = sessionStorage.getItem(this.storageKey());
      if (text) {
        const p: unknown = JSON.parse(text);
        if (!validStockPending(p, this.actor())) throw Error('Invalid recovery reference');
        this.pending.set(p);
        this.mode.set(p.kind);
        this.notice.set('An earlier stock entry may not have saved. Check it below before you record anything else.');
      }
    } catch {
      this.storageError.set(true);
      this.error.set(
        'This browser could not read or save the backup of your unfinished work, so stock entries are paused to avoid duplicates. Make sure this browser allows site storage. If this message stays, keep this tab open and contact your coordinator.',
      );
    }
    void this.load();
  }
  private handle(e: unknown) {
    this.error.set(describeError(e));
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      this.context.set(null);
      this.lots.set([]);
      this.selected.set(null);
      this.latest.set(null);
      this.entries.set([]);
      this.outcome.set(null);
      this.input.set(blank());
    }
  }
  async load() {
    if (this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const c = await this.api.context(this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.context.set(c);
      if (!c) {
        this.notice.set('Stock recording is not available yet. No balances or receipts are shown.');
        return;
      }
      // Owner (17 Dec 2026): Stock and Receive stock never open empty; the first warehouse is chosen already. A link may
      // name the warehouse and the level (the Overview's Low stock: `?warehouse=…&level=low`).
      const q = this.route.snapshot.queryParamMap,
        wantWarehouse = q?.get('warehouse');
      // The Overview's Needs attention lines open the same way, each with its status (21 Dec 2026).
      const level = q?.get('level');
      if (level === 'low' || level === 'out' || level === 'uncounted' || level === 'quarantined' || level === 'expired')
        this.level.set(level);
      if (!this.warehouse() && wantWarehouse && c.warehouses.some((w) => w.id === wantWarehouse)) this.warehouse.set(wantWarehouse);
      if (!this.warehouse() && c.warehouses.length) this.warehouse.set(c.warehouses[0]!.id);
      const requested = this.route.snapshot.queryParamMap?.get('lot');
      if (requested && !this.pending() && c.capabilities.view_inventory) {
        const selected = await this.api.balance(requested, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (selected.lot_id !== requested)
          throw new ApiError(409, 'TARGET_MISMATCH', 'The requested batch does not match the saved record');
        this.selected.set(selected);
        this.warehouse.set(selected.warehouse.id);
        this.item.set(selected.item.id);
      }
      if (this.warehouse() && c.capabilities.view_inventory) await this.readInventory(false);
      if (this.view === 'stock-ledger' && this.selected()) await this.readLedger(false);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    this.openSingle(epoch);
  }
  /** A new warehouse or item changes the choices: read the context again, keeping the current selection. */
  async filters(warehouse: string, item: string) {
    if (this.locked()) return;
    this.notice.set('');
    this.warehouse.set(warehouse);
    this.item.set(item);
    this.selected.set(null);
    this.latest.set(null);
    this.entries.set([]);
    this.lots.set([]);
    this.cursor.set(null);
    this.outcome.set(null);
    this.conflict.set(false);
    this.error.set('');
    if (warehouse) await this.inventory();
  }
  private async readInventory(more: boolean) {
    const epoch = this.epoch,
      w = this.warehouse(),
      i = this.item();
    // Every batch of the warehouse is read (up to ten server pages), then shown ten to a page.
    let r = await this.api.inventory(w, i || undefined, more ? (this.cursor() ?? undefined) : undefined, this.controller?.signal);
    const all = more ? [...this.lots(), ...r.items] : [...r.items];
    for (let n = 0; n < 9 && r.next_cursor; n++) {
      r = await this.api.inventory(w, i || undefined, r.next_cursor, this.controller?.signal);
      if (epoch !== this.epoch || w !== this.warehouse() || i !== this.item()) return;
      all.push(...r.items);
    }
    if (epoch !== this.epoch || w !== this.warehouse() || i !== this.item()) return;
    this.lots.set(all);
    if (!more) this.lotPage.set(0);
    this.cursor.set(r.next_cursor);
    this.checked.set(r.server_time);
  }
  async inventory(more = false) {
    if (this.busy() || this.writing() || !this.warehouse()) return;
    this.busy.set(true);
    const epoch = this.epoch;
    try {
      await this.readInventory(more);
      this.error.set('');
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    if (!more) this.openSingle(epoch);
  }
  /** Flow 3 (16 Dec 2026): the Ledger is about movements, so with a single batch its movements open straight away. */
  private openSingle(epoch: number) {
    if (
      epoch === this.epoch &&
      (this.view === 'stock-ledger' || this.view === 'stock-receive') &&
      this.lots().length === 1 &&
      !this.selected()
    )
      void this.choose(this.lots()[0]!.lot_id);
  }
  async choose(id: string) {
    if (this.locked() || this.busy()) return;
    this.keepConfirmed = false;
    this.notice.set('');
    this.selected.set(null);
    this.latest.set(null);
    this.entries.set([]);
    this.outcome.set(null);
    // Owner (17 Dec 2026): the time it arrived starts at now; staff change it only for an earlier delivery.
    this.input.set({ ...blank(), occurred_at: reliefNowToMinute() });
    this.error.set('');
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const lot = await this.api.balance(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.selected.set(lot);
      this.mode.set('receive');
      if (this.view === 'stock-ledger') await this.readLedger(false);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  set<K extends keyof Input>(key: K, value: Input[K]) {
    if (this.locked()) return;
    this.input.update((d) => ({ ...d, [key]: value, ...(key !== 'confirmed' && !this.keepConfirmed ? { confirmed: false } : {}) }));
  }
  /** Each missing or invalid field, named by its label on the form (Final-QA L-3). */
  problems(lot: StockLot, d: Input, opening: boolean) {
    const time = Date.parse(d.occurred_at),
      out: string[] = [];
    if (!exactDecimalValid(d.quantity, lot.unit.precision, opening))
      out.push(
        `${opening ? 'Starting count' : 'Quantity received'} (${lot.unit.unit_code}): enter ${lot.unit.precision ? `a number with up to ${lot.unit.precision} decimal places` : 'a whole number'}${opening ? '; zero is allowed' : ', more than zero'}.`,
      );
    if (!d.occurred_at || !Number.isFinite(time)) out.push(`${opening ? 'When it was counted' : 'When it arrived'}: fill this in.`);
    else if (time > Date.now()) out.push(`${opening ? 'When it was counted' : 'When it arrived'}: it cannot be in the future.`);
    if (!d.source.trim()) out.push('Delivery proof: fill this in.');
    if (!opening && !d.provider.trim()) out.push('Supplier or donor: fill this in.');
    if (opening && !d.reason.trim()) out.push('Why you are entering the starting count: fill this in.');
    if (!d.confirmed) out.push('Tick "I counted it and checked the batch, quantity, time and proof".');
    return out;
  }
  private refuse(message: string) {
    this.error.set(message);
    this.keepConfirmed = true;
    revealAlert(this.host, this.injector);
  }
  time(value: string) {
    this.set('occurred_at', reliefTimeFromPHT(value));
  }
  changeMode(mode: 'receive' | 'opening') {
    if (this.locked()) return;
    this.keepConfirmed = false;
    this.notice.set('');
    this.mode.set(mode);
    this.input.set(blank());
    this.error.set('');
  }
  private async readLedger(more: boolean) {
    const lot = this.selected();
    if (!lot) return;
    if (!this.context()?.capabilities.view_ledger) {
      this.ledgerError.set('You don’t have access to the stock record.');
      return;
    }
    const epoch = this.epoch;
    const r = await this.api.ledger(
      lot.item.id,
      lot.warehouse.id,
      lot.lot_id,
      more ? (this.ledgerCursor() ?? undefined) : undefined,
      this.controller?.signal,
    );
    if (epoch !== this.epoch || this.selected()?.lot_id !== lot.lot_id) return;
    this.entries.set(more ? [...this.entries(), ...r.items] : r.items);
    this.ledgerCursor.set(r.next_cursor);
    this.ledgerError.set('');
  }
  async ledger(more = false) {
    if (this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      await this.readLedger(more);
    } catch (e) {
      if (epoch === this.epoch) this.ledgerError.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  async compare() {
    const lot = this.selected();
    if (!lot || this.busy() || this.writing()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const current = await this.api.balance(lot.lot_id, this.controller?.signal);
      if (epoch === this.epoch) this.latest.set(current);
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  adopt() {
    const latest = this.latest();
    if (!latest || this.pending()) return;
    this.keepConfirmed = false;
    this.selected.set(latest);
    this.latest.set(null);
    this.conflict.set(false);
    this.input.update((d) => ({ ...d, confirmed: false }));
    this.error.set('');
    this.notice.set('Loaded the current batch. Your entries are kept; check and confirm them again.');
  }
  async submit() {
    const lot = this.selected(),
      d = this.input(),
      opening = this.mode() === 'opening';
    if (!lot || this.busy() || this.locked() || !this.canWrite() || this.storageError()) return;
    this.notice.set('');
    if (
      this.context()?.dependencies.stock_recording !== 'available' ||
      (!opening && !lot.receive.allowed) ||
      (opening && lot.opening.state !== 'unknown')
    ) {
      this.refuse('This stock action is unavailable for the selected batch. Nothing was sent.');
      return;
    }
    const problems = this.problems(lot, d, opening);
    if (problems.length) {
      this.refuse(['Some details need fixing. Nothing was sent; your entries are kept.', ...problems].join(' '));
      return;
    }
    const common = { client_uuid: crypto.randomUUID(), expected_version: lot.lot_version, expected_item_version: lot.item.version };
    const body: DeclareOpening | ReceiveStock = opening
      ? { ...common, fields: { quantity: d.quantity, occurred_at: d.occurred_at, source: d.source, reason: d.reason } }
      : {
          ...common,
          fields: {
            quantity: d.quantity,
            damaged: '0',
            condition: 'usable',
            occurred_at: d.occurred_at,
            source: d.source,
            provider: d.provider,
            // Relief stage B (21 Dec 2026): a delivery receipt or PO number, sent only when filled in.
            ...(d.reference.trim() ? { reference: d.reference.trim() } : {}),
            reason: d.reason,
            follow_up: '',
          },
        };
    const pending: Pending = {
      schema: 1,
      actor: this.actor(),
      lot: lot.lot_id,
      kind: this.mode(),
      binding: { item_id: lot.item.id, warehouse_id: lot.warehouse.id, unit_code: lot.unit.unit_code, precision: lot.unit.precision },
      body,
    };
    try {
      if (sessionStorage.getItem(this.storageKey()) !== null) throw Error('Earlier marker exists');
      sessionStorage.setItem(this.storageKey(), JSON.stringify(pending));
    } catch {
      this.storageError.set(true);
      this.error.set('The original entry could not be kept safely in this browser. Nothing was sent.');
      return;
    }
    this.pending.set(pending);
    await this.sendOriginal();
  }
  private retained(p: Pending) {
    try {
      if (!validStockPending(p, this.actor()) || sessionStorage.getItem(this.storageKey()) !== JSON.stringify(p))
        throw Error('Changed marker');
      return true;
    } catch {
      this.storageError.set(true);
      this.error.set('Your last entry couldn’t be read back. Check whether it was saved before entering anything else.');
      return false;
    }
  }
  private clearPending() {
    const p = this.pending();
    if (p && !this.retained(p)) return;
    try {
      sessionStorage.removeItem(this.storageKey());
      this.pending.set(null);
    } catch {
      this.storageError.set(true);
      this.error.set(
        'Your entry was saved, but this browser could not clear its note of it. Reload the page before you record another entry.',
      );
    }
  }
  private async accepted(result: StockOutcome) {
    const p = this.pending(),
      r = result.original;
    if (!p || !this.retained(p)) return;
    if (
      !r ||
      r.command_uuid !== p.body.client_uuid ||
      r.lot_id !== p.lot ||
      r.kind !== (p.kind === 'opening' ? 'stock_opening' : 'stock_receive') ||
      !exactDecimalEquivalent(r.quantity, p.body.fields.quantity, p.binding.precision) ||
      r.item_id !== p.binding.item_id ||
      r.warehouse_id !== p.binding.warehouse_id ||
      r.unit?.unit_code !== p.binding.unit_code ||
      r.unit?.precision !== p.binding.precision ||
      r.unit?.item_version !== p.body.expected_item_version ||
      r.lot_before_version !== p.body.expected_version ||
      r.lot_after_version !== p.body.expected_version + 1 ||
      !text(r.actor_user_id, 200) ||
      r.acting_person_id !== this.access.current().id ||
      result.current.lot_id !== p.lot
    ) {
      this.error.set(
        'The returned result does not match the original stock entry. Recovery is still pending; no new entry is allowed in its place.',
      );
      return;
    }
    this.warehouse.set(result.current.warehouse.id);
    this.item.set(result.current.item.id);
    this.outcome.set(result);
    this.selected.set(result.current);
    this.clearPending();
    this.input.set(blank());
    this.keepConfirmed = false;
    this.conflict.set(false);
    // Owner (17 Dec 2026): the saved card says it; the line above the page only repeated the toast.
    this.toasts.success('Stock entry recorded.');
    try {
      await this.readInventory(false);
      await this.readLedger(false);
    } catch {
      // Shown on every view (Receive stock too), not only on Stock history's own line.
      this.error.set('Saved, but the stock couldn’t refresh. Press Refresh; don’t enter it again.');
    }
  }
  async sendOriginal() {
    const p = this.pending();
    if (!p || this.writing() || this.busy() || p.actor !== this.actor() || !this.canWrite() || !this.retained(p)) return;
    const epoch = this.epoch;
    this.writing.set(true);
    this.error.set('');
    this.notice.set('');
    const dispatchGuard = () =>
      epoch === this.epoch &&
      p.actor === this.actor() &&
      this.pending() === p &&
      this.canView() &&
      this.canWrite() &&
      !this.storageError() &&
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id;
    try {
      const r =
        p.kind === 'opening'
          ? await this.api.opening(p.lot, p.body as DeclareOpening, dispatchGuard)
          : await this.api.receive(p.lot, p.body as ReceiveStock, dispatchGuard);
      if (epoch === this.epoch) await this.accepted(r);
    } catch (e) {
      if (epoch === this.epoch) {
        if (
          e instanceof ApiError &&
          [
            'VERSION_CONFLICT',
            'RELIEF_STOCK_UNIT_CHANGED',
            'RELIEF_OPENING_ALREADY_DECLARED',
            'RELIEF_OPENING_UNKNOWN',
            'RELIEF_STOCK_RECEIVE_UNSUPPORTED',
            'VALIDATION_FAILED',
            'RELIEF_QUANTITY',
            'RELIEF_UNIT_PRECISION',
          ].includes(e.code)
        ) {
          this.clearPending();
          this.conflict.set(e.status === 409);
          this.refuse(describeError(e, STOCK_LABELS) + ' Your entries are kept.');
        } else {
          this.handle(e);
          // "Did not reply" only when it didn't; a refusal it did send is named above (describeError), and either way the
          // entry may be saved, so the check comes first.
          this.notice.set(
            (e instanceof ApiError && e.status > 0 ? 'The save was not confirmed.' : 'The server did not reply.') +
              ' Press “Check if it was saved” before you enter anything else.',
          );
          revealAlert(this.host, this.injector);
        }
      }
    } finally {
      if (epoch === this.epoch) this.writing.set(false);
    }
  }
  async recover() {
    const p = this.pending();
    if (!p || this.busy() || this.writing() || !this.retained(p)) return;
    const epoch = this.epoch;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const r = await this.api.recover(p.body.client_uuid, this.controller?.signal);
      if (epoch === this.epoch) await this.accepted(r);
    } catch (e) {
      if (epoch === this.epoch) {
        if (e instanceof ApiError && e.status === 404)
          this.error.set('We couldn’t find your last entry yet. It may still be saved: check the stock history before entering it again.');
        else this.handle(e);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
}
