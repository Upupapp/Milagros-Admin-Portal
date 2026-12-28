import { batchName } from '../core/relief-batch-name';
import { plainQty, qtyUnit, unitFor } from '../core/relief-qty';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { ManilaPipe, fmtDate } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { reasonDetailTexts, reasonText } from '../core/relief-reason-text';
import { batchExpired, firstExpiryFirst, stockChoiceReservable } from '../core/relief-stock-selection';
import type { PhysicalStockChoice, PhysicalStockSelectionView } from '../core/relief-stock-selection';
export type StockSelectionIntent =
  | { kind: 'load_more' | 'refresh' | 'compare' }
  | {
      kind: 'reserve';
      fields: {
        expected_intake_version: number;
        expected_operation_version: number;
        claim_id: string;
        expected_claim_version: number;
        warehouse_id: string;
        lot_id: string;
        expected_lot_version: number;
        item_id: string;
        unit: PhysicalStockSelectionView['claim']['unit'];
        quantity: string;
        reference: string | null;
      };
    };
/** Explicit UI selection only. No API, local reservation, stock decrement or handover. */
@Component({
  selector: 'app-relief-stock-selector',
  imports: [ManilaPipe, FormsModule],
  templateUrl: './relief-stock-selector.html',
  styleUrl: './relief-rule-editor.css',
})
export class ReliefStockSelector {
  /** A batch's name as staff say it. */
  readonly batchName = batchName;
  /** Server reasons in plain words, chosen by code (never the server's message). */
  readonly text = reasonText;
  readonly details = reasonDetailTexts;
  readonly context = input.required<PhysicalStockSelectionView>();
  readonly busy = input(false);
  readonly uncertain = input('');
  readonly blocked = input(false);
  readonly conflict = input(false);
  readonly error = input('');
  /** The warehouse to start from: the one this person last used here, or the plan's (28 Dec 2026). '' for the plan's alone. */
  readonly startWarehouse = input('');
  /** The proof typed for the last family, filled in as the note. */
  readonly note = input('');
  readonly action = output<StockSelectionIntent>();
  readonly warehouse = signal('');
  readonly lot = signal('');
  readonly reference = signal('');
  readonly reviewed = signal(false);
  readonly changed = signal(false);
  readonly dirty = signal(false);
  readonly previousSelection = signal('');
  private baseline = '';
  private identity = '';
  readonly warehouses = computed(() => [...new Map(this.context().options.map((x) => [x.warehouse.id, x.warehouse])).values()]);
  readonly lots = computed(() => this.context().options.filter((x) => x.warehouse.id === this.warehouse()));
  readonly selected = computed(() => this.lots().find((x) => x.lot_id === this.lot()));
  readonly locked = computed(
    () => this.busy() || !!this.uncertain() || this.blocked() || this.conflict() || this.changed() || !this.context().reserve.allowed,
  );
  readonly selectedUsable = computed(() => stockChoiceReservable(this.selected(), this.context().claim, this.context().checked_at));
  readonly expired = (row: PhysicalStockChoice) => batchExpired(row, this.context().checked_at);
  readonly day = fmtDate;
  readonly valid = computed(
    () =>
      !this.locked() &&
      this.reviewed() &&
      this.selectedUsable() &&
      this.reference().length <= 2000 &&
      (!this.context().reference_required || !!this.reference().trim()),
  );
  /**
   * What the grey "Hold the approved amount" still waits for, in the form's order (practice run, 26 Dec 2026: with the batch
   * chosen and the box ticked it stayed grey for the empty note, and nothing said so). A batch that can't be used says why itself.
   */
  readonly holdBlocker = computed(() => {
    if (this.locked() || this.valid()) return '';
    if (!this.warehouses().length) return 'No warehouse you can use has a batch of this item. Check Inventory.';
    if (!this.warehouse()) return 'Choose a warehouse.';
    if (!this.selected()) return 'Choose a batch.';
    if (!this.selectedUsable()) return '';
    if (this.context().reference_required && !this.reference().trim()) return 'Write the note, such as the hand-out list or logbook page.';
    return this.reviewed() ? '' : 'Tick the box to say you checked the quantity, the warehouse and the batch.';
  });
  private stamp() {
    const c = this.context(),
      selected = c.options.find((x) => x.lot_id === this.lot());
    return JSON.stringify([
      c.actor,
      c.intake_id,
      c.intake_version,
      c.operation_version,
      c.claim,
      c.reserve,
      c.reference_required,
      c.binding ?? null,
      this.lot(),
      selected
        ? [
            selected.lot_version,
            selected.warehouse.version ?? null,
            selected.expected_claim_version ?? null,
            selected.unit,
            selected.recorded_available,
            selected.opening,
            selected.expiry_kind,
            selected.expires_on,
            selected.physical_operation,
          ]
        : null,
    ]);
  }
  constructor() {
    effect(() => {
      const stamp = this.stamp(),
        identity = JSON.stringify([this.context().actor, this.context().intake_id]);
      untracked(() => {
        if (identity !== this.identity) {
          this.identity = identity;
          this.clear();
          this.baseline = this.stamp();
          return;
        }
        if (stamp === this.baseline) return;
        this.reviewed.set(false);
        if (this.baseline && this.dirty()) {
          this.changed.set(true);
          return;
        }
        this.clear();
        this.baseline = this.stamp();
      });
    });
    effect(() => {
      this.busy();
      this.uncertain();
      this.blocked();
      this.conflict();
      untracked(() => this.reviewed.set(false));
    });
  }
  /**
   * The warehouse and the batch to use first, as Hand over now chooses them (28 Dec 2026): from `start` when it has a batch
   * that can cover the amount, otherwise the one that expires first anywhere. An expired or empty batch is never chosen.
   */
  private pick(start: string) {
    const c = this.context(),
      usable = firstExpiryFirst(c.options.filter((r) => stockChoiceReservable(r, c.claim, c.checked_at))),
      row = usable.find((r) => r.warehouse.id === start) ?? usable[0];
    this.warehouse.set(row?.warehouse.id ?? (this.warehouses().some((w) => w.id === start) ? start : ''));
    this.lot.set(row?.lot_id ?? '');
    this.previousSelection.set(row ? row.warehouse.label + ' / ' + row.lot_label : '');
  }
  private clear() {
    // Typhoon Ada run (21 Dec 2026): the plan's warehouse for this barangay is chosen first, as Hand over now does.
    this.pick(this.startWarehouse() || this.context().site_warehouse_id || '');
    this.reference.set(this.note());
    this.reviewed.set(false);
    this.changed.set(false);
    this.dirty.set(false);
  }
  protected readonly q = plainQty;
  /** Review run 3 (19 Dec 2026): "100 packs", "1 pack". */
  protected readonly qu = qtyUnit;
  protected readonly unitFor = unitFor;
  chooseWarehouse(value: string) {
    if (this.locked()) return;
    // Its batch that expires first comes with it, when it has one that can cover the amount.
    this.pick(value);
    if (this.warehouse() !== value) {
      this.warehouse.set(value);
      this.lot.set('');
      this.previousSelection.set('');
    }
    this.dropped.set('');
    this.reviewed.set(false);
    this.dirty.set(true);
    this.baseline = this.stamp();
  }
  chooseLot(value: string) {
    if (this.locked()) return;
    this.dropped.set('');
    const row = this.lots().find((x) => x.lot_id === value);
    if (value && !row) return;
    this.lot.set(value);
    this.previousSelection.set(row ? row.warehouse.label + ' / ' + row.lot_label : '');
    this.reviewed.set(false);
    this.dirty.set(true);
    this.baseline = this.stamp();
  }
  updateReference(value: string) {
    if (this.locked()) return;
    this.reference.set(value);
    this.reviewed.set(false);
    this.dirty.set(true);
  }
  /** Set when a review with the current stock had to drop the chosen batch because it is no longer offered. */
  readonly dropped = signal('');
  /** Take the current stock and keep what still applies: the reference, and the warehouse and batch while they are still offered (QA follow-up). */
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    const w = this.warehouse(),
      l = this.lot(),
      ref = this.reference(),
      before = this.previousSelection(),
      options = this.context().options;
    this.clear();
    const row = options.find((x) => x.warehouse.id === w && x.lot_id === l);
    if (row) {
      this.warehouse.set(w);
      this.lot.set(l);
      this.previousSelection.set(row.warehouse.label + ' / ' + row.lot_label);
    } else if (w) this.pick(w);
    this.dropped.set(
      l && !row
        ? (before || 'The batch you chose') +
            ' is no longer offered. ' +
            (this.lot() ? 'The batch to use first is chosen instead: check it.' : 'Choose a batch again.')
        : '',
    );
    this.reference.set(ref);
    this.dirty.set(!!(w || l || ref));
    this.baseline = this.stamp();
  }
  acknowledgeRecorded() {
    this.clear();
    this.baseline = this.stamp();
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  reserve() {
    if (!this.valid()) return;
    const c = this.context(),
      lot = this.selected()!;
    this.action.emit({
      kind: 'reserve',
      fields: {
        expected_intake_version: c.intake_version,
        expected_operation_version: c.operation_version,
        claim_id: c.claim.id,
        expected_claim_version: c.claim.version,
        warehouse_id: lot.warehouse.id,
        lot_id: lot.lot_id,
        expected_lot_version: lot.lot_version,
        item_id: c.claim.item_id,
        unit: structuredClone(c.claim.unit),
        quantity: c.claim.quantity,
        reference: this.reference().trim() || null,
      },
    });
  }
}
