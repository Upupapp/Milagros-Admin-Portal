import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { ApiError, describeError } from '../../core/api-client';
import { API_CONFIG } from '../../core/api-config';
import { batchName } from '../../core/relief-batch-name';
import { qtyUnit } from '../../core/relief-qty';
import { ReliefStockApi, exactDecimalValid, readAllLots, type InventoryContext, type StockLot } from '../../core/relief-stock-api';
import { countAtoms } from '../../core/stock-correction-api';
import { MOVE_ERRORS, MOVE_LABELS, StockMoveApi, type StockMoveOutcome } from '../../core/stock-move-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { warehouseInUse } from '../../core/relief-warehouse-remove';
import { Icon } from '../../core/ui';
import { BackLink } from '../back-link';
import { RELIEF_STYLES, ReliefTabs } from './relief-kit';
import { WhoCanNote } from './who-can';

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
export function moveProblem(lot: StockLot | null, d: Draft): string {
  if (!lot) return 'Choose the batch.';
  const p = lot.unit.precision,
    q = countAtoms(d.quantity.trim(), p);
  if (q === null || q <= 0n) return 'Enter how much, as a number' + (p ? ' with up to ' + p + ' decimal places.' : ' (whole numbers).');
  const free = countAtoms(lot.balance.available ?? '', p);
  if (free === null || q > free) return 'This batch has only ' + qtyUnit(lot.balance.available ?? '0', lot.unit.unit_code) + ' free.';
  if (!d.to) return 'Choose the warehouse to move it to.';
  return '';
}

/** True when a batch read again differs from the one the form was filled from: its record or its stock. */
export function changedSince(was: StockLot, now: StockLot): boolean {
  return (
    now.lot_version !== was.lot_version ||
    now.balance.on_hand !== was.balance.on_hand ||
    now.balance.available !== was.balance.available ||
    now.balance.reserved !== was.balance.reserved
  );
}

/**
 * Inventory › Move stock (relief stage B, 21 Dec 2026): move part of a batch to another warehouse of the same office. One
 * request per save; the same request is resent unchanged after an unclear answer, so it is never done twice. Ella (22 Dec
 * 2026): setting stock aside is not on the website, so moving is the only thing this page does.
 */
@Component({
  selector: 'app-stock-move',
  imports: [FormsModule, RouterLink, ReliefTabs, Icon, BackLink, WhoCanNote],
  template: `
    <app-relief-tabs scope="none" active="inventory" desc="Move stock to another warehouse." />
    <header class="rhead">
      <a class="rlink" appBackLink="/sakuna/relief-and-logistics/inventory" #bk="back"
        ><app-icon name="back" [size]="14" />{{ bk.label('Inventory') }}</a
      >
      <h2>Move stock</h2>
    </header>
    @if (!allowed()) {
      <p class="rnote" role="status">Sign in with your own staff account that can correct stock to move stock.</p>
    } @else if (loadError()) {
      <div class="rnote bad" role="alert">
        <p>{{ loadError() }}</p>
        <div class="racts"><button type="button" class="btn small" (click)="load()">Try again</button></div>
      </div>
    } @else if (!ctx()) {
      <p class="rhint" role="status">Reading your warehouses…</p>
    } @else if (!canMove() && !ctx()!.warehouses.length) {
      <section class="rcard">
        <h2>You aren’t assigned to a warehouse yet</h2>
        <p>Ask the Super Admin.</p>
      </section>
    } @else if (!canMove()) {
      <app-who-can tab="sakuna" item="Relief & logistics" action="Adjust stock" lead="You can’t move stock yourself." verb="move it" orElse="whoever may correct stock in this warehouse" />
    } @else if (done(); as o) {
      <section class="rcard" aria-labelledby="move-done">
        <h3 id="move-done">{{ doneTitle() }}</h3>
        <p>{{ doneLine() }}</p>
        @if (leftLine()) { <p class="rhint">{{ leftLine() }}</p> }
        <div class="racts">
          <a class="btn primary" routerLink="/sakuna/relief-and-logistics/inventory" [queryParams]="{ warehouse: warehouse() }">Back to Inventory</a>
          <button type="button" class="btn" (click)="again()">Do another</button>
        </div>
      </section>
    } @else {
      <form class="rcard" (ngSubmit)="save()" aria-labelledby="move-h">
        <h3 id="move-h" class="sr-only">Move stock</h3>
        <p class="rhint">The goods go to the other warehouse. Only stock free to give can move.</p>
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
              <option value="">{{ busy() ? 'Reading batches…' : movable().length ? 'Choose the batch' : lotsLost() ? 'The batches couldn’t be read just now' : 'No batch here has stock free to move' }}</option>
              @for (l of movable(); track l.lot_id) {
                <option [value]="l.lot_id">{{ l.item.name }} · {{ batchName(l.lot_code) }} · {{ qty(l.balance.available, l) }} free</option>
              }
              @if (stuck(); as l) {
                <option [value]="l.lot_id">{{ l.item.name }} · {{ batchName(l.lot_code) }} · {{ l.balance.available === null ? 'not counted yet' : 'none free to move' }}</option>
              }
            </select></label
          >
        </div>
        @if (lot(); as l) {
          <dl class="rkv mfacts">
            <div><dt>On hand</dt><dd>{{ qty(l.balance.on_hand, l) }}</dd></div>
            <div><dt>Free to give</dt><dd>{{ qty(l.balance.available, l) }}</dd></div>
            <div><dt>Held for families</dt><dd>{{ qty(l.balance.reserved, l) }}</dd></div>
          </dl>
          @if (l.transfer && !l.transfer.allowed) {
            <p class="rnote warn" role="status">{{ transferBlocked(l) }}</p>
          }
        }
        <div class="mgrid">
          <label class="rfield"
              >Move to<span class="req-mark" aria-hidden="true">*</span
              ><select name="to" [ngModel]="draft().to" (ngModelChange)="set('to', $event)" [disabled]="sending()">
                <option value="">{{ targets().length ? 'Choose the warehouse' : 'No other warehouse you can move it to' }}</option>
                @for (w of targets(); track w.id) {
                  <option [value]="w.id">{{ w.name }}</option>
                }
              </select></label
            >
          <label class="rfield"
            >Quantity{{ lot() ? ' (' + lot()!.unit.unit_code + ')' : '' }}<span class="req-mark" aria-hidden="true">*</span
            ><input name="quantity" inputmode="decimal" maxlength="25" autocomplete="off" [ngModel]="draft().quantity" (ngModelChange)="set('quantity', $event)" [disabled]="sending()"
          /></label>
          <label class="rfield"
            >Reference number (Optional)<input name="reference" maxlength="120" autocomplete="off" placeholder="For example TR-2026-0007" [ngModel]="draft().reference" (ngModelChange)="set('reference', $event)" [disabled]="sending()"
          /></label>
          <!-- Review at 1017 px (22 Dec 2026): Notes sits beside Reference number, as on Receive stock. -->
          <label class="rfield"
            >Notes (Optional)<textarea
              name="reason"
              rows="2"
              maxlength="500"
              [ngModel]="draft().reason"
              (ngModelChange)="set('reason', $event)"
              [disabled]="sending()"
            ></textarea></label
          >
        </div>
        @if (error()) {
          <p class="rnote bad" role="alert">{{ error() }}</p>
        }
        @if (lotsLost()) {
          <p class="rnote warn" role="status">The batches in this warehouse couldn’t be read. {{ lotsLost() }}@if (!lotsRefused()) { {{ ' ' }}<button type="button" class="rlink" (click)="readLotsAgain()">Try again</button> }</p>
        }
        <!-- The main button at the bottom right, as on Receive stock and Correct a count; what still stops it at its left. -->
        <div class="racts">
          @if (problem() && lot()) {
            <span class="rhint">{{ problem() }}</span>
          }
          <span class="sp"></span>
          <button class="btn primary" type="submit" [disabled]="sending() || !!problem()">{{ sending() ? 'Saving…' : 'Move the stock' }}</button>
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
      .mfacts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .req-mark { color: var(--rose); margin-left: var(--s-0); }
    `,
  ],
})
export class StockMovePage {
  private readonly toasts = inject(Toasts);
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
  /** Walkthrough (22 Dec 2026): only batches with stock free to give can move, so only they are offered. */
  readonly movable = computed(() => this.lots().filter((l) => (countAtoms(l.balance.available ?? '', l.unit.precision) ?? 0n) > 0n));
  /** The batch the page opened with, when nothing in it can move: its box still names it (it stood empty, 25 Dec 2026). */
  readonly stuck = computed(() => {
    const l = this.lot();
    return l && !this.movable().includes(l) ? l : null;
  });
  readonly draft = signal<Draft>(blank());
  readonly busy = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  /** 30 Dec 2026: why the warehouse's batches could not be read, which is not "no batch here". */
  readonly lotsLost = signal('');
  /** Refused, reading them again changes nothing. */
  readonly lotsRefused = signal(false);
  /** The batch the address named, for reading them again. */
  private wanted = '';
  readonly done = signal<{ outcome: StockMoveOutcome; quantity: string; lot: StockLot; to: string } | null>(null);
  /** Whether this account may move stock, from the server's capabilities (absent on an older server: no). */
  readonly canMove = computed(() => !!this.ctx()?.capabilities.transfer_stock);
  /** Other warehouses of the same office: stock moves only within an office. */
  readonly targets = computed(() => {
    const ws = this.ctx()?.warehouses ?? [],
      from = ws.find((w) => w.id === this.warehouse());
    return from ? ws.filter((w) => w.id !== from.id && w.office_id === from.office_id && warehouseInUse(w)) : [];
  });
  readonly problem = computed(() => moveProblem(this.lot(), this.draft()));
  /** Live run L1.9 (25 Dec 2026): a filled form was lost to the side menu without a question. */
  readonly typed = typedWork({
    read: () => ({ lot: this.lotId(), ...this.draft() }),
    ask: 'This stock isn’t moved yet. Leave this page and discard what you entered?',
  });
  /** One request ID per exact request: an unclear answer is retried with the same ID, a changed request gets a new one. */
  private uuid: { key: string; id: string } | null = null;
  private epoch = 0;
  private controller: AbortController | null = null;

  constructor() {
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
      await this.pickWarehouse(c.warehouses.some((w) => w.id === want) ? want! : (c.warehouses[0]?.id ?? ''), this.query.get('lot') ?? '');
    } catch (e) {
      this.loadError.set(describeError(e));
    }
  }
  /** Every batch of the warehouse: the server lists the oldest first, 50 at a time, so a new batch was never offered (25 Dec 2026). */
  async pickWarehouse(id: string, lot = '') {
    this.controller?.abort();
    const controller = (this.controller = new AbortController()),
      epoch = ++this.epoch;
    this.warehouse.set(id);
    this.lots.set([]);
    this.lotId.set('');
    this.set('to', '');
    this.lotsLost.set('');
    this.wanted = lot;
    if (!id) return;
    this.busy.set(true);
    try {
      const lots = await readAllLots(this.stock, id, undefined, controller.signal);
      if (epoch !== this.epoch) return;
      this.lots.set(lots);
      if (lots.some((l) => l.lot_id === lot)) this.lotId.set(lot);
      else if (lot) this.error.set('That batch isn’t in this warehouse’s list. Choose the batch to move.');
    } catch (e) {
      if (epoch === this.epoch && !controller.signal.aborted) {
        this.lotsRefused.set(e instanceof ApiError && [401, 403, 404].includes(e.status));
        this.lotsLost.set(describeError(e));
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }
  /** The same warehouse again: the receiving warehouse chosen meanwhile stays. */
  readLotsAgain() {
    const to = this.draft().to,
      read = this.pickWarehouse(this.warehouse(), this.wanted);
    this.set('to', to);
    return read;
  }
  private async refreshLots() {
    const id = this.warehouse();
    if (!id) return;
    try {
      const lots = await readAllLots(this.stock, id);
      if (this.warehouse() === id) this.lots.set(lots);
    } catch {
      // The message already asks to refresh.
    }
  }
  pickLot(id: string) {
    this.lotId.set(id);
    this.error.set('');
  }
  set(key: keyof Draft, value: string) {
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.error.set('');
  }
  qty(v: string | null, l: StockLot) {
    return v === null ? 'Not counted' : qtyUnit(v, l.unit.unit_code);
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
    return 'Moved ' + amount;
  }
  /** After a move: what the batch still has free here, from the server's answer, so the next move starts from it. */
  leftLine() {
    const d = this.done(),
      now = d?.outcome.current;
    if (!d || !now || now.lot_id !== d.lot.lot_id || now.balance.available === null) return '';
    return (
      batchName(now.lot_code) + ' now has ' + qtyUnit(now.balance.available, now.unit.unit_code) + ' free in ' + now.warehouse.name + '.'
    );
  }
  doneLine() {
    const d = this.done();
    if (!d) return '';
    const what = d.lot.item.name + ' · ' + batchName(d.lot.lot_code);
    const to = this.warehouseName(d.to);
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
  private warehouseName(id: string) {
    return this.ctx()?.warehouses.find((w) => w.id === id)?.name ?? 'the other warehouse';
  }
  again() {
    this.done.set(null);
    this.draft.set(blank());
    this.typed.settled();
    this.uuid = null;
    void this.pickWarehouse(this.warehouse(), this.lotId());
  }

  async save() {
    const l = this.lot(),
      d = this.draft();
    if (!l || this.sending() || this.problem()) return;
    const key = JSON.stringify([l.lot_id, l.lot_version, d.quantity.trim(), d.to, d.reference.trim(), d.reason.trim()]);
    // The same request again after an unclear answer: resent as it was, so the server answers its first outcome.
    const resend = this.uuid?.key === key;
    if (!resend) this.uuid = { key, id: crypto.randomUUID() };
    const client_uuid = this.uuid!.id,
      quantity = d.quantity.trim();
    this.sending.set(true);
    this.error.set('');
    try {
      // Matrix G I35: a page left open while the same batch moved in another tab or on another computer moved a second
      // pack without a word. Before a new move, the batch is read again; if its stock changed since the page read it,
      // nothing is sent, the new figures are shown, and the person checks and presses again.
      if (!resend) {
        const fresh = await this.stock.balance(l.lot_id).catch(() => null);
        if (fresh && changedSince(l, fresh)) {
          this.lots.update((all) => all.map((x) => (x.lot_id === fresh.lot_id ? fresh : x)));
          this.uuid = null;
          this.error.set(
            'This batch changed since you opened this page: it now has ' +
              this.qty(fresh.balance.available, fresh) +
              ' free (it had ' +
              this.qty(l.balance.available, l) +
              ' free). Nothing was moved. Check the amount, then press Move the stock again.',
          );
          return;
        }
      }
      const outcome = await this.api.transfer(l.lot_id, {
        client_uuid,
        expected_version: l.lot_version,
        to_warehouse_id: d.to,
        quantity,
        ...(d.reference.trim() ? { reference: d.reference.trim() } : {}),
        ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
      });
      this.uuid = null;
      this.done.set({ outcome, quantity, lot: l, to: d.to });
      this.toasts.success(this.doneTitle() + ' to ' + this.warehouseName(d.to) + '.');
      this.typed.settled();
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
