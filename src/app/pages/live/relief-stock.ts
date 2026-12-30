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
import { expiryText } from '../../core/relief-stock-table';
import { ApiError, describeError } from '../../core/api-client';
import type { FieldLabels } from '../../core/api-client';
import { reliefLocalTime, reliefNowToMinute, reliefTimeFromPHT } from '../../core/relief-time';
import {
  ReliefStockApi,
  InventoryContext,
  StockLot,
  StockOutcome,
  readAllLots,
  DeclareOpening,
  ReceiveStock,
  exactDecimalValid,
  aboveStockEntryMax,
  STOCK_ENTRY_MAX,
  exactDecimalEquivalent,
} from '../../core/relief-stock-api';
import { OfficeAssignmentHint } from './office-hint';
import { revealAlert } from '../reveal-alert';
import { plainKey } from '../../core/plain-words';
import { dateTime, realDate } from '../../core/dates';
import { StockBatchApi } from '../../core/stock-batch-api';
import type { CreateBatch } from '../../core/stock-batch-api';
import type { ReliefLot } from '../../core/relief-api';
import { nextBatchCode } from '../../core/relief-cycle-code';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { withWarehousesInUse } from '../../core/relief-warehouse-remove';
import { load as loadSaved, save as keepSaved } from '../../core/persist';

/** Where Receive stock remembers the warehouse a person last received into (FI-59), with their id after it. */
const LAST_WAREHOUSE = 'relief-last-warehouse:';
/** Matrix G G-DATA-9: the usual sources of relief goods, offered as suggestions in Supplier or donor. */
export const DONOR_SUGGESTIONS = ['LGU fund (MDRRM Fund)', 'DSWD', 'Province of Masbate', 'NGO: ', 'Private donor: ', 'Other: '] as const;
import { Icon } from '../../core/ui';
import { ServerClock } from '../../core/server-clock';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { BackLink } from '../back-link';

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
    // The server takes a supplier or donor of up to 1,000 characters (relief ReceiveBody, 24 Dec 2026).
    text(receive.provider, 1000) &&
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
/** FI-59 (24 Dec 2026): the new batch's boxes on Receive stock, named as on New empty batch. */
const BATCH_LABELS: FieldLabels = {
  '/data/lot_code': 'Batch code',
  '/data/expiry_kind': 'Expiry',
  '/data/expires_on': 'Expiry date',
};
type NewBatch = { code: string; expiry: '' | 'known' | 'unknown' | 'not_applicable'; date: string };
/** The server said no for good: the request can be corrected and sent as a new one (as New empty batch decides). */
const refusedForGood = (e: unknown) =>
  e instanceof ApiError &&
  ([400, 401, 403, 422].includes(e.status) || (e.status === 409 && ['DUPLICATE', 'RELIEF_REFERENCE_OFFICE'].includes(e.code)));
const blank = (): Input => ({ quantity: '', source: '', provider: '', reference: '', reason: '', occurred_at: '', confirmed: false });

@Component({
  selector: 'app-relief-stock',
  imports: [DidNote, FormsModule, RouterLink, OfficeAssignmentHint, Icon, ReliefTabs, SavedCard, BackLink],
  templateUrl: './relief-stock.html',
  styleUrls: ['../vulnerability.css', '../centres.css'],
  styles: [
    RELIEF_STYLES,
    // Buttons and fields are the size of every relief page's (36 px), not vulnerability.css's taller ones.
    `:host .btn{min-height:var(--ctl)}
    code{overflow-wrap:anywhere}
    .rgrid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--s-3)}
    @media (max-width:900px){.rgrid3{grid-template-columns:minmax(0,1fr)}}
    /* A batch reads with its packs and its expiry, so its box is the widest; the expiry was cut off on a laptop (31 Dec 2026). */
    @media (min-width:1201px){.rgrid3.place{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr)}}
    @media (min-width:901px) and (max-width:1200px){.rgrid3.place{grid-template-columns:repeat(2,minmax(0,1fr))}.rgrid3.place>:nth-child(n+3){grid-column:1/-1}}
    .pickhint{grid-column:3;margin-top:calc(-1 * var(--s-2))}
    @media (max-width:900px){.pickhint{grid-column:auto}}
    .rfield select{white-space:nowrap;text-overflow:ellipsis}
    .intobatch{margin:0;padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-50);font-size:var(--fs-sm);color:var(--text)}.intobatch b{font-weight:500;color:var(--ink)}
    .rnote h3{margin:0 0 var(--s-1);font-size:var(--fs-sm);font-weight:600;color:inherit}.rnote p{margin:0}.rnote{display:flex;flex-direction:column;gap:var(--s-1)}
    .rnote ul{margin:0;padding-left:var(--s-5)}
    .check{display:flex;gap:var(--s-2);align-items:flex-start;font-size:var(--fs-sm)}.racts>.check{align-items:center}
    .newbatch{padding:var(--s-3);border:1px solid var(--line);border-radius:var(--r-md)}
    .newbatch legend{padding:0 var(--s-1);font-size:var(--fs-sm);font-weight:500;color:var(--ink)}
    .newbatch .rhint,.newbatch .rnote{margin:0}`,
  ],
})
export class ReliefStockPage {
  readonly api = inject(ReliefStockApi);
  protected readonly donors = DONOR_SUGGESTIONS;
  private readonly toasts = inject(Toasts);
  readonly access = inject(AccessService);
  private readonly serverClock = inject(ServerClock);
  private config = inject(API_CONFIG);
  private route = inject(ActivatedRoute);
  readonly context = signal<InventoryContext | null>(null);
  readonly warehouse = signal('');
  readonly item = signal('');
  /** The chosen warehouse's batches of the chosen item: the Batch box's choices. */
  readonly lots = signal<StockLot[]>([]);
  /** 30 Dec 2026: the warehouse and item whose batches were read. "No batch here yet" is said only then, or a second one is made. */
  private readonly lotsFor = signal('');
  readonly lotsRead = computed(() => this.lotsFor() === this.warehouse() + '|' + this.item());
  /** Master table (Ella, 22 Dec 2026): the Batch box holds a batch, or 'new' for "A new batch" (made on this page, FI-59). */
  readonly batchChoice = signal('');
  private readonly batchApi = inject(StockBatchApi);
  /**
   * FI-59 (24 Dec 2026): "A new batch" is made right here, with its code and expiry, and then chosen, so a donor truck is
   * logged in one page. The code follows this item's last batch here, as on New empty batch.
   */
  readonly newBatch = signal<NewBatch>({ code: '', expiry: '', date: '' });
  /**
   * 25 Dec 2026: the server takes stock whose expiry isn't known yet and records the expiry later (its batches carry
   * `record_expiry`), so "Not known yet" is offered. An older server refuses such a delivery, so there it is not.
   */
  readonly expiryLater = signal(false);
  readonly makingBatch = signal(false);
  readonly batchError = signal('');
  /** The request's reference: kept until the batch is made or refused, so pressing again never makes a second batch. */
  private readonly batchRef = signal('');
  /** The reply didn't come back: the batch may exist, so its boxes stay as sent and the next press checks first. */
  readonly batchUnclear = signal(false);
  readonly newBatchMissing = computed(() => {
    const b = this.newBatch(),
      out: string[] = [];
    if (!b.code.trim()) out.push('Batch code');
    if (!b.expiry) out.push('Expiry');
    else if (b.expiry === 'known' && !realDate(b.date)) out.push('Expiry date');
    return out;
  });
  readonly pastNewExpiry = computed(() => {
    const b = this.newBatch();
    return b.expiry === 'known' && realDate(b.date) && b.date < this.serverClock.today();
  });
  /** The Item box: the warehouse office's items in use, and the chosen batch's item even when it is no longer in use. */
  readonly items = computed(() => {
    const c = this.context(),
      w = c?.warehouses.find((x) => x.id === this.warehouse());
    if (!c || !w) return [];
    return c.items.filter((i) => i.office_id === w.office_id && (i.active || i.id === this.item()));
  });
  readonly selected = signal<StockLot | null>(null);
  readonly latest = signal<StockLot | null>(null);
  readonly input = signal<Input>(blank());
  readonly mode = signal<'receive' | 'opening'>('receive');
  /** Asked about before it is lost; an entry sent is kept by its reference. The page's own time and code don't count. */
  readonly typed = typedWork({
    read: () => ({ entry: this.input(), batch: this.batchChoice() === 'new' ? this.newBatch() : null }),
    saved: () => !!this.pending() || !!this.outcome(),
    ask: 'This stock isn’t recorded yet. Leave this page and discard what you entered?',
  });
  readonly outcome = signal<StockOutcome | null>(null);
  readonly pending = signal<Pending | null>(null);
  readonly busy = signal(false);
  readonly writing = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly conflict = signal(false);
  readonly storageError = signal(false);
  readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics') &&
      can(this.access.current(), 'sakuna', 'Relief & logistics', 'View'),
  );
  readonly actor = computed(() => JSON.stringify([this.access.signedIn()?.id, this.access.current().id, this.access.viewingAs()]));
  /** "A new batch" is offered to someone who can make one (Manage relief catalogue): `core/relief-catalogue-access.ts`. */
  readonly catalogueShown = computed(() => reliefCatalogueShown(this.access, this.config));
  /** Relief stage B: the receipt number shows only once the server takes it. */
  readonly stageB = computed(() => reliefStageB(this.context()?.capabilities as Partial<Record<string, boolean>> | undefined));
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
  /** The saved card's main button: after a new batch's starting count the next thing is the delivery itself (walkthrough, 22 Dec 2026). */
  nextLabel(o: StockOutcome) {
    return o.original.kind === 'stock_opening' ? 'Add the delivery' : 'Receive more';
  }
  link(view: string) {
    return ['/sakuna/relief-and-logistics', view];
  }
  /** A batch's expiry as Inventory writes it. */
  readonly expiry = expiryText;
  /** A choice in the Batch box: "FFP-001 · 20 packs on hand · expires 31 Mar 2027". */
  batchOption(l: StockLot) {
    const e = expiryText(l);
    return [
      batchName(l.lot_code),
      l.balance.on_hand === null
        ? 'not counted yet'
        : plainQty(l.balance.on_hand) + ' ' + unitFor(l.balance.on_hand, l.unit.unit_code) + ' on hand',
      e === 'No expiry' ? 'no expiry' : e === 'Not known' ? 'expiry not known' : 'expires ' + e,
    ].join(' · ');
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
    this.lotsFor.set('');
    this.selected.set(null);
    this.latest.set(null);
    this.warehouse.set('');
    this.item.set('');
    this.batchChoice.set('');
    this.input.set(blank());
    this.outcome.set(null);
    this.pending.set(null);
    this.error.set('');
    this.notice.set('');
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
      this.outcome.set(null);
      this.input.set(blank());
    }
  }
  async load() {
    if (this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      // Remove warehouse (22 Dec 2026): a removed warehouse takes no stock, so it is not offered.
      const c = withWarehousesInUse(await this.api.context(this.controller?.signal));
      if (epoch !== this.epoch) return;
      this.context.set(c);
      if (!c) {
        this.notice.set('Stock recording is not available yet. No balances or receipts are shown.');
        return;
      }
      // Owner (17 Dec 2026): Receive stock never opens empty: the first warehouse is chosen already. Master table (Ella,
      // 22 Dec 2026): opened from a row or a batch (`?lot=…`) the warehouse, item and batch are chosen; from a
      // warehouse's or an item's page (`?warehouse=…`, `?item=…`) that one is.
      const q = this.route.snapshot.queryParamMap,
        wantWarehouse = q?.get('warehouse'),
        wantItem = q?.get('item'),
        requested = q?.get('lot');
      if (requested && !this.pending() && c.capabilities.view_inventory) {
        const selected = await this.api.balance(requested, this.controller?.signal);
        if (epoch !== this.epoch) return;
        if (selected.lot_id !== requested)
          throw new ApiError(409, 'TARGET_MISMATCH', 'The requested batch does not match the saved record');
        this.selected.set(selected);
        this.batchChoice.set(selected.lot_id);
        this.warehouse.set(selected.warehouse.id);
        this.item.set(selected.item.id);
      }
      if (!this.warehouse() && wantWarehouse && c.warehouses.some((w) => w.id === wantWarehouse)) this.warehouse.set(wantWarehouse);
      const wantOffice = c.items.find((i) => i.id === wantItem)?.office_id;
      // An item's page names the item: its first warehouse of the same office is chosen with it.
      if (!this.warehouse() && wantOffice) this.warehouse.set(c.warehouses.find((w) => w.office_id === wantOffice)?.id ?? '');
      // FI-59 (matrix G): otherwise the warehouse this person last received into, then the first one.
      const last = loadSaved<string>(LAST_WAREHOUSE + this.access.current().id, '');
      if (!this.warehouse() && last && c.warehouses.some((w) => w.id === last)) this.warehouse.set(last);
      if (!this.warehouse() && c.warehouses.length) this.warehouse.set(c.warehouses[0]!.id);
      if (!this.item() && wantItem && this.items().some((i) => i.id === wantItem)) this.item.set(wantItem);
      if (!this.item() && this.items().length === 1) this.item.set(this.items()[0]!.id);
      if (this.warehouse() && this.item() && c.capabilities.view_inventory) await this.readLots();
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    this.openSingle(epoch);
  }
  /** The Warehouse box: the item stays when the new warehouse's office has it; the batch is chosen again. */
  async pickWarehouse(warehouse: string) {
    if (this.locked() || this.makingBatch()) return;
    this.warehouse.set(warehouse);
    if (!this.items().some((i) => i.id === this.item())) this.item.set(this.items().length === 1 ? this.items()[0]!.id : '');
    await this.reread();
  }
  /** The Item box. */
  async pickItem(item: string) {
    if (this.locked() || this.makingBatch()) return;
    this.item.set(item);
    await this.reread();
  }
  async readBatchesAgain() {
    if (!this.locked() && !this.makingBatch()) await this.reread();
  }
  /** The Batch box: a batch is read afresh (its current counts) before anything is entered; "A new batch" opens none. */
  async pickBatch(choice: string) {
    if (this.locked() || this.busy() || this.makingBatch()) return;
    this.batchChoice.set(choice);
    if (choice && choice !== 'new') await this.choose(choice);
    else {
      if (choice === 'new') this.startNewBatch();
      this.typed.settled();
      this.selected.set(null);
      this.outcome.set(null);
      this.error.set('');
    }
  }
  private async reread() {
    this.notice.set('');
    this.batchChoice.set('');
    // Another warehouse or item: a new batch started for the last one is left (its code is refused if made twice).
    this.batchRef.set('');
    this.batchUnclear.set(false);
    this.batchError.set('');
    this.selected.set(null);
    this.latest.set(null);
    this.lots.set([]);
    this.lotsFor.set('');
    this.outcome.set(null);
    this.conflict.set(false);
    this.error.set('');
    if (!this.warehouse() || !this.item() || this.busy()) return;
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      await this.readLots();
    } catch (e) {
      if (epoch === this.epoch) this.handle(e);
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
    this.openSingle(epoch);
  }
  /** The new batch's code starts from this item's batches here; a request still being checked keeps what was sent. */
  private startNewBatch() {
    this.batchError.set('');
    if (this.batchRef()) return;
    const name = this.items().find((i) => i.id === this.item())?.name ?? '';
    this.newBatch.set({
      code: nextBatchCode(
        this.lots().map((l) => l.lot_code),
        name,
      ),
      expiry: '',
      date: '',
    });
    if (!this.expiryLater() && !this.lots().length) void this.checkExpiryLater();
  }
  /** With no batch of the item here to tell, any batch in the warehouse says whether the expiry can be recorded later. */
  private async checkExpiryLater() {
    try {
      const page = await this.api.inventory(this.warehouse(), undefined, undefined, this.controller?.signal);
      if (page.items.some((l) => l.record_expiry)) this.expiryLater.set(true);
    } catch {
      /* "Not known yet" just isn't offered */
    }
  }
  setNewBatch<K extends keyof NewBatch>(key: K, value: NewBatch[K]) {
    if (this.makingBatch() || this.batchUnclear()) return;
    this.newBatch.update((b) => ({ ...b, [key]: value, ...(key === 'expiry' ? { date: '' } : {}) }));
    this.batchError.set('');
  }
  /** Makes the new batch (the same request as New empty batch), then reads the batches again and chooses it. */
  async makeBatch() {
    const w = this.warehouse(),
      i = this.item(),
      b = this.newBatch();
    if (this.makingBatch() || this.locked() || this.busy() || !w || !i || this.newBatchMissing().length) return;
    const ref = this.batchRef() || crypto.randomUUID(),
      data: CreateBatch['data'] = {
        warehouse_id: w,
        item_id: i,
        lot_code: b.code.trim(),
        expiry_kind: b.expiry as 'known' | 'unknown' | 'not_applicable',
        expires_on: b.expiry === 'known' ? b.date : null,
      };
    this.batchRef.set(ref);
    const epoch = this.epoch;
    this.makingBatch.set(true);
    this.batchError.set('');
    try {
      const made = await this.sendBatch(ref, data);
      if (epoch !== this.epoch) return;
      this.batchRef.set('');
      this.batchUnclear.set(false);
      if (made.id !== ref || made.warehouse_id !== w || made.item_id !== i || made.lot_code !== data.lot_code)
        throw new ApiError(409, 'REFERENCE_MISMATCH', 'The batch made does not match the details you sent.');
      this.toasts.success(`Batch ${batchName(made.lot_code)} made. Enter what arrived.`);
      this.makingBatch.set(false);
      await this.readLots();
      if (epoch !== this.epoch) return;
      await this.choose(made.id);
      // The server wants a starting count before a delivery (G4.7). A batch made a moment ago is empty, so the count is
      // filled in as 0 for the person to tick and save; then "Add the delivery" records what arrived.
      const l = this.selected();
      if (epoch === this.epoch && l?.lot_id === made.id && l.opening.state === 'unknown' && this.context()?.capabilities.declare_opening) {
        this.changeMode('opening');
        this.input.set({
          ...blank(),
          quantity: '0',
          reason: 'New batch, made empty just now',
          occurred_at: reliefNowToMinute(0, this.serverClock.now()),
        });
        this.typed.settled();
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (refusedForGood(e)) {
        this.batchRef.set('');
        this.batchUnclear.set(false);
      }
      this.batchError.set(
        describeError(e, BATCH_LABELS) +
          (this.batchUnclear()
            ? ' It isn’t clear whether the batch was made. Press the button again to check: it never makes a second one.'
            : ''),
      );
    } finally {
      if (epoch === this.epoch) this.makingBatch.set(false);
    }
  }
  /** After a reply that didn't come back, the batch is read by its reference before it is sent again. */
  private async sendBatch(ref: string, data: CreateBatch['data']): Promise<ReliefLot> {
    if (this.batchUnclear()) {
      try {
        return await this.batchApi.current(ref, this.controller?.signal);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      }
    }
    try {
      return await this.batchApi.create({ client_uuid: ref, data });
    } catch (e) {
      if (!refusedForGood(e)) this.batchUnclear.set(true);
      throw e;
    }
  }
  /** Every batch of the item in the warehouse (`readAllLots`). */
  private async readLots() {
    const epoch = this.epoch,
      w = this.warehouse(),
      i = this.item();
    const all = await readAllLots(this.api, w, i, this.controller?.signal);
    if (epoch !== this.epoch || w !== this.warehouse() || i !== this.item()) return;
    this.lots.set(all);
    this.lotsFor.set(w + '|' + i);
    if (all.some((l) => l.record_expiry)) this.expiryLater.set(true);
  }
  /** With one batch of the item there, it is chosen for you. */
  private openSingle(epoch: number) {
    if (epoch === this.epoch && this.lots().length === 1 && !this.selected() && !this.batchChoice())
      void this.pickBatch(this.lots()[0]!.lot_id);
  }
  async choose(id: string) {
    if (this.locked() || this.busy()) return;
    this.keepConfirmed = false;
    this.notice.set('');
    this.selected.set(null);
    this.latest.set(null);
    this.outcome.set(null);
    this.batchChoice.set(id);
    // Owner (17 Dec 2026): the time it arrived starts at now; staff change it only for an earlier delivery.
    this.input.set({ ...blank(), occurred_at: reliefNowToMinute(0, this.serverClock.now()) });
    this.typed.settled();
    this.error.set('');
    const epoch = this.epoch;
    this.busy.set(true);
    try {
      const lot = await this.api.balance(id, this.controller?.signal);
      if (epoch !== this.epoch) return;
      this.selected.set(lot);
      this.mode.set('receive');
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
    else if (aboveStockEntryMax(d.quantity))
      out.push(
        `${opening ? 'Starting count' : 'Quantity received'} (${lot.unit.unit_code}): ${d.quantity} is more than ${STOCK_ENTRY_MAX.toLocaleString('en-PH')} at once. Check the number; record a bigger delivery in parts.`,
      );
    if (!d.occurred_at || !Number.isFinite(time)) out.push(`${opening ? 'When it was counted' : 'When it arrived'}: fill this in.`);
    else if (time > this.serverClock.now()) out.push(`${opening ? 'When it was counted' : 'When it arrived'}: it cannot be in the future.`);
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
    this.typed.settled();
    this.error.set('');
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
    keepSaved(LAST_WAREHOUSE + this.access.current().id, result.current.warehouse.id);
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
      await this.readLots();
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
