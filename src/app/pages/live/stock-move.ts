import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { batchName } from '../../core/relief-batch-name';
import { qtyUnit } from '../../core/relief-qty';
import { ReliefStockApi, exactDecimalValid, type InventoryContext, type StockLot } from '../../core/relief-stock-api';
import { countAtoms } from '../../core/stock-correction-api';
import { MOVE_ERRORS, MOVE_LABELS, StockMoveApi, type StockMoveOutcome } from '../../core/stock-move-api';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';

export type MoveAction = 'transfer' | 'set_aside' | 'release';
interface Draft {
  quantity: string;
  to: string;
  reference: string;
  reason: string;
}
const blank = (): Draft => ({ quantity: '', to: '', reference: '', reason: '' });

/**
 * What is wrong with a move before it is sent, in staff words, or '' when it can be sent. The server checks again.
 * Exported for the spec.
 */
export function moveProblem(action: MoveAction, lot: StockLot | null, d: Draft): string {
  if (!lot) return 'Choose the batch.';
  const p = lot.unit.precision,
    q = countAtoms(d.quantity.trim(), p);
  if (q === null || q <= 0n) return 'Enter how much, as a number' + (p ? ' with up to ' + p + ' decimal places.' : ' (whole numbers).');
  const free = countAtoms(lot.balance.available ?? '', p),
    aside = countAtoms(lot.balance.quarantined ?? '', p);
  if (action === 'release') {
    if (aside === null || q > aside)
      return 'This batch has only ' + qtyUnit(lot.balance.quarantined ?? '0', lot.unit.unit_code) + ' set aside.';
  } else if (free === null || q > free)
    return 'This batch has only ' + qtyUnit(lot.balance.available ?? '0', lot.unit.unit_code) + ' free.';
  if (action === 'transfer' && !d.to) return 'Choose the warehouse to move it to.';
  if (action !== 'transfer' && !d.reason.trim()) return 'Say why.';
  return '';
}

/**
 * Inventory › Move or set aside stock (relief stage B, 21 Dec 2026): move part of a batch to another warehouse of the
 * same office, set some aside (quarantine: kept, not given out), or release what was set aside. One request per save;
 * the same request is resent unchanged after an unclear answer, so it is never done twice.
 */
@Component({
  selector: 'app-stock-move',
  imports: [FormsModule, RouterLink, ReliefTabs, Icon, BackLink],
  template: `
    <app-relief-tabs active="inventory" desc="Move stock to another warehouse, or set it aside so it is not given out." />
    <header class="rhead">
      <a class="rlink" appBackLink="/sakuna/relief-and-logistics/inventory" #bk="back"
        ><app-icon name="back" [size]="14" />{{ bk.label('Inventory') }}</a
      >
      <h2>Move or set aside stock</h2>
    </header>
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account that can correct stock to move or set aside stock.</p>
    } @else if (loadError()) {
      <div class="rnote bad" role="alert">
        <p>{{ loadError() }}</p>
        <div class="racts"><button type="button" class="btn small" (click)="load()">Try again</button></div>
      </div>
    } @else if (!ctx()) {
      <p class="rhint" role="status">Reading your warehouses…</p>
    } @else if (!actions().length) {
      <p class="rnote" role="status">Moving or setting aside stock is not available for your account yet. Ask the Super Admin.</p>
    } @else if (done(); as o) {
      <section class="rcard" aria-labelledby="move-done">
        <h3 id="move-done">{{ doneTitle() }}</h3>
        <p>{{ doneLine() }}</p>
        <div class="racts">
          <a class="btn primary" routerLink="/sakuna/relief-and-logistics/inventory" [queryParams]="{ warehouse: warehouse() }">Back to Inventory</a>
          <button type="button" class="btn" (click)="again()">Do another</button>
        </div>
      </section>
    } @else {
      <form class="rcard" (ngSubmit)="save()" aria-labelledby="move-h">
        <h3 id="move-h" class="sr-only">Move or set aside stock</h3>
        <div class="seg segbar fill" role="radiogroup" aria-label="What to do">
          @for (a of actions(); track a.key) {
            <button type="button" role="radio" [attr.aria-checked]="action() === a.key" [class.on]="action() === a.key" [disabled]="sending()" (click)="pickAction(a.key)">
              {{ a.label }}
            </button>
          }
        </div>
        <p class="rhint">{{ actionHint() }}</p>
        <div class="mgrid">
          <label class="rfield"
            >Warehouse<select name="warehouse" [ngModel]="warehouse()" (ngModelChange)="pickWarehouse($event)" [disabled]="sending()">
              @for (w of ctx()!.warehouses; track w.id) {
                <option [value]="w.id">{{ w.name }}{{ w.active === false ? ' (removed)' : '' }}</option>
              }
            </select></label
          >
          <label class="rfield"
            >Batch<span class="req-mark" aria-hidden="true">*</span
            ><select name="lot" [ngModel]="lotId()" (ngModelChange)="pickLot($event)" [disabled]="sending() || busy()">
              <option value="">{{ busy() ? 'Reading batches…' : lots().length ? 'Choose the batch' : 'No batches here' }}</option>
              @for (l of lots(); track l.lot_id) {
                <option [value]="l.lot_id">{{ l.item.name }} · {{ batchName(l.lot_code) }}</option>
              }
            </select></label
          >
        </div>
        @if (lot(); as l) {
          <dl class="rkv mfacts">
            <div><dt>On hand</dt><dd>{{ qty(l.balance.on_hand, l) }}</dd></div>
            <div><dt>Free to give</dt><dd>{{ qty(l.balance.available, l) }}</dd></div>
            <div><dt>Set aside</dt><dd>{{ qty(l.balance.quarantined, l) }}</dd></div>
            <div><dt>Held for requests</dt><dd>{{ qty(l.balance.reserved, l) }}</dd></div>
          </dl>
          @if (action() === 'transfer' && l.transfer && !l.transfer.allowed) {
            <p class="rnote warn" role="status">{{ transferBlocked(l) }}</p>
          }
        }
        <div class="mgrid">
          @if (action() === 'transfer') {
            <label class="rfield"
              >Move to<span class="req-mark" aria-hidden="true">*</span
              ><select name="to" [ngModel]="draft().to" (ngModelChange)="set('to', $event)" [disabled]="sending()">
                <option value="">{{ targets().length ? 'Choose the warehouse' : 'No other warehouse of this office' }}</option>
                @for (w of targets(); track w.id) {
                  <option [value]="w.id">{{ w.name }}</option>
                }
              </select></label
            >
          }
          <label class="rfield"
            >Quantity{{ lot() ? ' (' + lot()!.unit.unit_code + ')' : '' }}<span class="req-mark" aria-hidden="true">*</span
            ><input name="quantity" inputmode="decimal" maxlength="25" autocomplete="off" [ngModel]="draft().quantity" (ngModelChange)="set('quantity', $event)" [disabled]="sending()"
          /></label>
          @if (action() === 'transfer') {
            <label class="rfield"
              >Reference number (Optional)<input name="reference" maxlength="120" autocomplete="off" placeholder="For example TR-2026-0007" [ngModel]="draft().reference" (ngModelChange)="set('reference', $event)" [disabled]="sending()"
            /></label>
          }
          <!-- Review at 1017 px (22 Dec 2026): Notes sits beside Reference number (Why? beside Quantity), as on Receive stock. -->
          <label class="rfield"
            >{{ action() === 'transfer' ? 'Notes (Optional)' : 'Why?' }}@if (action() !== 'transfer') {<span class="req-mark" aria-hidden="true">*</span>}<textarea
              name="reason"
              rows="2"
              maxlength="500"
              [placeholder]="action() === 'set_aside' ? 'For example: packs got wet, waiting for checking' : action() === 'release' ? 'For example: checked, safe to give' : ''"
              [ngModel]="draft().reason"
              (ngModelChange)="set('reason', $event)"
              [disabled]="sending()"
            ></textarea></label
          >
        </div>
        @if (error()) {
          <p class="rnote bad" role="alert">{{ error() }}</p>
        }
        <!-- The main button at the bottom right, as on Receive stock and Correct a count; what still stops it at its left. -->
        <div class="racts">
          @if (problem() && lot()) {
            <span class="rhint">{{ problem() }}</span>
          }
          <span class="sp"></span>
          <button class="btn primary" type="submit" [disabled]="sending() || !!problem()">{{ sending() ? 'Saving…' : saveLabel() }}</button>
        </div>
      </form>
    }
  `,
  styles: [
    RELIEF_STYLES,
    `
      .mgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
      /* Notes beside a one-line box starts one line high and grows as it is filled. */
      .mgrid textarea { min-height: var(--ctl); field-sizing: content; }
      @media (max-width: 800px) { .mgrid { grid-template-columns: minmax(0, 1fr); } }
      .mfacts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      @media (max-width: 800px) { .mfacts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .req-mark { color: var(--rose); margin-left: var(--s-0); }
    `,
  ],
})
export class StockMovePage {
  private readonly access = inject(AccessService);
  private readonly config = inject(API_CONFIG);
  private readonly stock = inject(ReliefStockApi);
  private readonly api = inject(StockMoveApi);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly batchName = batchName;
  readonly allowed = computed(
    () =>
      this.config.mode === 'api' &&
      !!this.access.signedIn() &&
      this.access.signedIn()?.id === this.access.current().id &&
      !this.access.viewingAs() &&
      canOpenSub(this.access.current(), 'sakuna', 'relief-and-logistics'),
  );
  readonly ctx = signal<InventoryContext | null>(null);
  readonly loadError = signal('');
  readonly warehouse = signal('');
  readonly lots = signal<StockLot[]>([]);
  readonly lotId = signal('');
  readonly lot = computed(() => this.lots().find((l) => l.lot_id === this.lotId()) ?? null);
  readonly action = signal<MoveAction>('transfer');
  readonly draft = signal<Draft>(blank());
  readonly busy = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  readonly done = signal<{ action: MoveAction; outcome: StockMoveOutcome; quantity: string; lot: StockLot; to: string } | null>(null);
  /** The actions this account may take, from the server's capabilities (absent on an older server: none). */
  readonly actions = computed(() => {
    const c = this.ctx()?.capabilities;
    return [
      ...(c?.transfer_stock ? [{ key: 'transfer' as const, label: 'Move to another warehouse' }] : []),
      ...(c?.quarantine_stock
        ? [
            { key: 'set_aside' as const, label: 'Set aside' },
            { key: 'release' as const, label: 'Release what was set aside' },
          ]
        : []),
    ];
  });
  /** Other warehouses of the same office: stock moves only within an office. */
  readonly targets = computed(() => {
    const ws = this.ctx()?.warehouses ?? [],
      from = ws.find((w) => w.id === this.warehouse());
    return from ? ws.filter((w) => w.id !== from.id && w.office_id === from.office_id && warehouseInUse(w)) : [];
  });
  readonly problem = computed(() => moveProblem(this.action(), this.lot(), this.draft()));
  /** One request ID per exact request: an unclear answer is retried with the same ID, a changed request gets a new one. */
  private uuid: { key: string; id: string } | null = null;
  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
    const want = this.query.get('do');
    if (want === 'set_aside' || want === 'release' || want === 'transfer') this.action.set(want);
    if (this.allowed()) void this.load();
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.controller?.abort();
    });
  }

  async load() {
    this.loadError.set('');
    try {
      const read = await this.stock.context();
      if (!read) throw new ApiError(503, 'RELIEF_EXECUTION_NOT_AVAILABLE', 'Stock recording is not available yet.');
      // Remove warehouse (22 Dec 2026): a removed warehouse is offered only when the address names it (a Move link from
      // its batch), so stock left in it can still move out; it is never a place to move to.
      const want = this.query.get('warehouse'),
        c = { ...read, warehouses: read.warehouses.filter((w) => warehouseInUse(w) || w.id === want) };
      this.ctx.set(c);
      if (this.actions().length && !this.actions().some((a) => a.key === this.action())) this.action.set(this.actions()[0]!.key);
      await this.pickWarehouse(c.warehouses.some((w) => w.id === want) ? want! : (c.warehouses[0]?.id ?? ''), this.query.get('lot') ?? '');
    } catch (e) {
      this.loadError.set(describeError(e));
    }
  }
  async pickWarehouse(id: string, lot = '') {
    this.controller?.abort();
    const controller = (this.controller = new AbortController()),
      epoch = ++this.epoch;
    this.warehouse.set(id);
    this.lots.set([]);
    this.lotId.set('');
    this.set('to', '');
    if (!id) return;
    this.busy.set(true);
    try {
      const page = await this.stock.inventory(id, undefined, undefined, controller.signal);
      if (epoch !== this.epoch) return;
      this.lots.set(page.items);
      if (page.items.some((l) => l.lot_id === lot)) this.lotId.set(lot);
    } catch (e) {
      if (epoch === this.epoch && !controller.signal.aborted) this.error.set(describeError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  private async refreshLots() {
    const id = this.warehouse();
    if (!id) return;
    try {
      const page = await this.stock.inventory(id);
      if (this.warehouse() === id) this.lots.set(page.items);
    } catch {
      // The message already asks to refresh.
    }
  }
  pickLot(id: string) {
    this.lotId.set(id);
    this.error.set('');
  }
  pickAction(a: MoveAction) {
    this.action.set(a);
    this.error.set('');
  }
  set(key: keyof Draft, value: string) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.error.set('');
  }
  qty(v: string | null, l: StockLot) {
    return v === null ? 'Not counted' : qtyUnit(v, l.unit.unit_code);
  }
  actionHint() {
    return this.action() === 'transfer'
      ? 'The goods leave this warehouse and arrive in the other one, under one record. Only stock free to give can move.'
      : this.action() === 'set_aside'
        ? 'Set-aside goods stay on the shelf but are not given out, for example while they are checked.'
        : 'Released goods can be given out again.';
  }
  saveLabel() {
    return this.action() === 'transfer' ? 'Move the stock' : this.action() === 'set_aside' ? 'Set it aside' : 'Release it';
  }
  transferBlocked(l: StockLot) {
    const r = l.transfer?.reasons ?? [];
    if (r.includes('NOTHING_AVAILABLE')) return 'Nothing in this batch is free to move.';
    if (r.includes('EXPIRED')) return 'This batch is past its expiry date, so it cannot be moved.';
    if (r.includes('EXPIRY_UNKNOWN')) return 'This batch has no known expiry date, so it cannot be moved.';
    if (r.includes('OPENING_UNKNOWN')) return 'This batch is not counted yet, so it cannot be moved.';
    return 'This batch cannot be moved right now.';
  }
  doneTitle() {
    const d = this.done();
    if (!d) return '';
    const amount = qtyUnit(d.quantity, d.lot.unit.unit_code);
    return d.action === 'transfer' ? 'Moved ' + amount : d.action === 'set_aside' ? 'Set aside ' + amount : 'Released ' + amount;
  }
  doneLine() {
    const d = this.done();
    if (!d) return '';
    const what = d.lot.item.name + ' · ' + batchName(d.lot.lot_code);
    if (d.action === 'transfer') {
      const to = this.ctx()?.warehouses.find((w) => w.id === d.to)?.name ?? 'the other warehouse';
      return (
        what +
        ', from ' +
        d.lot.warehouse.name +
        ' to ' +
        to +
        '.' +
        (d.outcome.original.to?.lot_created ? ' A batch with the same name was made there.' : '')
      );
    }
    return d.action === 'set_aside'
      ? what + '. It stays in ' + d.lot.warehouse.name + ' and is not given out until it is released.'
      : what + '. It can be given out again.';
  }
  again() {
    this.done.set(null);
    this.draft.set(blank());
    this.uuid = null;
    void this.pickWarehouse(this.warehouse(), this.lotId());
  }

  async save() {
    const l = this.lot(),
      d = this.draft(),
      action = this.action();
    if (!l || this.sending() || this.problem()) return;
    const key = JSON.stringify([action, l.lot_id, l.lot_version, d.quantity.trim(), d.to, d.reference.trim(), d.reason.trim()]);
    if (this.uuid?.key !== key) this.uuid = { key, id: crypto.randomUUID() };
    const client_uuid = this.uuid.id,
      quantity = d.quantity.trim();
    this.sending.set(true);
    this.error.set('');
    try {
      const outcome =
        action === 'transfer'
          ? await this.api.transfer(l.lot_id, {
              client_uuid,
              expected_version: l.lot_version,
              to_warehouse_id: d.to,
              quantity,
              ...(d.reference.trim() ? { reference: d.reference.trim() } : {}),
              ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
            })
          : await this.api.quarantine(l.lot_id, {
              client_uuid,
              expected_version: l.lot_version,
              quantity,
              reason: d.reason.trim(),
              direction: action,
            });
      this.uuid = null;
      this.done.set({ action, outcome, quantity, lot: l, to: d.to });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      const unclear = !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
      this.error.set(
        unclear
          ? 'We could not confirm it was saved. Press the button again: it will not be done twice.'
          : (MOVE_ERRORS[code] ?? describeError(e, MOVE_LABELS)),
      );
      if (!unclear) this.uuid = null;
      // A stale batch: read the batches again, keeping the choice and what was typed.
      if (code === 'VERSION_CONFLICT') void this.refreshLots();
    } finally {
      this.sending.set(false);
    }
  }
}
