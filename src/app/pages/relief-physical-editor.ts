import { batchName } from '../core/relief-batch-name';
import { plainQty, qtyUnit, unitFor } from '../core/relief-qty';
import { familyTitle } from '../core/relief-family';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { ManilaPipe, dateTime, fmtDate } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { ReliefStockSelector } from './relief-stock-selector';
import type { StockSelectionIntent } from './relief-stock-selector';
import { batchExpired, firstExpiryFirst, stockChoiceReservable } from '../core/relief-stock-selection';
import type { PhysicalStockSelectionView } from '../core/relief-stock-selection';
import { exactDecimalValid } from '../core/relief-stock-api';
import { toUnits } from '../core/relief-plan';
import { reliefLocalTime, reliefTimeFromPHT } from '../core/relief-time';
import { serverNow, stepLatest, stepStart } from '../core/relief-step-time';
import { sameOperationValue } from '../core/relief-operation-checks';
import { distributionPhaseLabel } from '../core/relief-distribution-view';
import type { PhysicalFields } from '../core/relief-physical-api';
import type * as T from '../core/relief-physical-extension';
import {
  HELD_BATCH_EXPIRED,
  anotherPersonFor,
  handOverBlockers,
  physicalBasis,
  physicalBasisChanges,
  physicalPermissions,
  physicalStockBasis,
} from '../core/relief-physical-model';
import type { HandOverAt } from '../core/relief-physical-model';
import { reasonText } from '../core/relief-reason-text';
import { typedPart } from '../core/typed-work';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';
import { reliefAppWord, reliefStageTone } from './relief-steps';
import { deskWarehouse, keepProof, keptProof } from '../core/handout-desk';

type CommandIntent = { [K in T.B2Kind]: { kind: K; fields: PhysicalFields<K> } }[T.B2Kind];
export type PhysicalEditorIntent =
  | CommandIntent
  | { kind: 'handover'; reserve: PhysicalFields<'reserve'>; at: HandOverAt }
  | { kind: 'refresh' | 'stock' | 'stock_load' | 'stock_more' | 'history' | 'recover' | 'compare' };
type FormKind = Exclude<T.B2Kind, 'reserve'>;
const physicalActionLabels: Record<FormKind, string> = {
  cancel: 'Cancel approved relief',
  expire: 'Free stock from an ended hold',
  release: 'Record release from the warehouse',
  deliver: 'Record delivery',
  receive: 'Record receipt by the family',
  resolve_variance: 'Resolve damaged or missing items',
};
export const physicalRecordLabels: Record<T.B2Kind, string> = {
  reserve: 'Stock held',
  cancel: 'Approved relief cancelled',
  expire: 'Stock freed from an ended hold',
  release: 'Released from the warehouse',
  deliver: 'Delivered',
  receive: 'Received by the family',
  resolve_variance: 'Damaged or missing items resolved',
};
const textValid = (value: string, required = true) => value.length <= 2000 && (!required || !!value.trim());
const ref = (value: { id: string; version: number }) => ({ id: value.id, version: value.version });
/** One batch in one warehouse, as the batch list names it. */
const batchKey = (r: { lot_id: string; warehouse: { id: string } }) => r.lot_id + '|' + r.warehouse.id;
/** Batches read before the first one to use is settled; an item with more keeps its Show more batches. */
const BATCHES = 200;

/** Coded normal B2 presentation. Emitted intents require the separately guarded transport/model. */
@Component({
  host: { '[class.embedded]': 'embedded()' },
  selector: 'app-relief-physical-editor',
  imports: [ManilaPipe, FormsModule, ReliefStockSelector, RouterLink, Icon],
  templateUrl: './relief-physical-editor.html',
  styleUrl: './relief-rule-editor.css',
})
export class ReliefPhysicalEditor {
  /** A batch's name as staff say it. */
  readonly batchName = batchName;
  readonly context = input.required<T.B2Context>();
  readonly options = input<T.B2StockOptions | null>(null);
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly conflict = input(false);
  /** The further batches couldn't be read (`ReliefPhysicalModel.moreStopped`): they are not asked for again by themselves. */
  readonly stockStopped = input(false);
  readonly uncertain = input('');
  readonly error = input('');
  /**
   * Owner (14–15 Dec 2026): under the request's stepper the page shows its title alone; its buttons sit in the
   * stepper's row. Inside the QR lookup, where there is no stepper, the title keeps its buttons beside it.
   */
  readonly headless = input(false);
  /** Redesign A (16 Dec 2026): inside the request page's step card, which already names the family and the approval. */
  /** Relief plan B8 (18 Dec 2026): the page shows the history once it is read, so this card's button then goes. */
  readonly historyShown = input(false);
  readonly embedded = input(false);
  /** FI-13: the family member the scanned relief QR names; chosen for the hand-over when the family has them. */
  readonly preferRecipient = input('');
  readonly action = output<PhysicalEditorIntent>();
  readonly kind = signal<FormKind | ''>('');
  readonly source = signal('');
  readonly reason = signal('');
  readonly citizenReason = signal('');
  readonly occurredAt = signal('');
  readonly recipient = signal('');
  readonly usable = signal('');
  readonly damaged = signal('');
  readonly missing = signal('');
  readonly physical = signal(false);
  readonly reviewed = signal(false);
  readonly dirty = signal(false);
  readonly changed = signal(false);
  readonly labels = physicalActionLabels;
  readonly formKinds = Object.keys(physicalActionLabels) as FormKind[];
  private readonly reviewedContext = signal<T.B2Context | null>(null);
  /** What changed since the basis the person reviewed, in the page's words (Final-QA F-3b). */
  readonly changes = computed(() => {
    const before = this.reviewedContext();
    return this.changed() && before ? physicalBasisChanges(before, this.context()) : [];
  });
  readonly stageLabel = distributionPhaseLabel;
  readonly reservationLabels = { active: 'Held', cancelled: 'Cancelled', expired: 'Hold ended', released: 'Released' };
  readonly closureLabels = {
    cancel: 'Relief cancelled',
    expire: 'Stock freed from an ended hold',
    release: 'Released from the warehouse',
  };
  readonly sourceLabels = { current: 'Unchanged', changed: 'Changed', unavailable: 'Cannot be read' };
  readonly permissions = physicalPermissions;
  readonly tone = reliefStageTone;
  /** Flow 3 (14 Dec 2026): the steps open now are buttons; the rest are listed once, with why, under the buttons. */
  readonly openKinds = computed(() => this.formKinds.filter((k) => this.context().capabilities[k].allowed));
  readonly closedKinds = computed(() => this.formKinds.filter((k) => !this.context().capabilities[k].allowed));
  /** Inside the request page the next step has its own button in the progress list, so only the others are listed here. */
  readonly otherKinds = computed(() => this.openKinds().filter((k) => !this.embedded() || k !== this.nextKind()));
  /** When this computer got the record on screen, by its own clock, and the time now by the server's (25 Dec 2026). */
  private since = Date.now();
  private now() {
    return serverNow(this.context(), this.since);
  }
  /** Fills "When it happened" with the time now, in Philippine time, to the second (never before the step it follows). */
  useNow() {
    this.update('occurredAt', reliefLocalTime(new Date(stepLatest(this.context(), this.now())).toISOString()));
  }
  /**
   * Why the approval may not hold any more. Once the relief is received or cancelled nothing is left to check: "The approval
   * must be checked again" stood above "All done for this family" (look check, 25 Dec 2026). Nor once it left the warehouse:
   * a pack that stands on the table is still given and its receipt recorded, whatever became of its program (26 Dec 2026).
   */
  readonly approvalNotes = computed(() => {
    const c = this.context();
    return c.release || c.receipt || c.cancellation ? [] : c.approved.reasons;
  });
  /** Nothing can be held for this approval as it stands; the note above the steps says why, and what can be done. */
  readonly holdStopped = computed(() => !!this.approvalNotes().length && !this.context().capabilities.reserve.allowed);
  /** A server reason in plain words, chosen by its code. */
  readonly text = reasonText;
  private baseline = '';
  private identity = '';
  readonly locked = computed(() => this.busy() || this.blocked() || this.conflict() || !!this.uncertain() || this.changed());
  readonly physicalEvent = computed(() => ['release', 'deliver', 'receive'].includes(this.kind()));
  readonly stock = computed<PhysicalStockSelectionView | null>(() => {
    const p = this.options(),
      c = this.context();
    return p && sameOperationValue(p.actor, c.actor)
      ? {
          actor: c.actor,
          intake_id: c.intake.id,
          intake_version: c.intake.version,
          operation_version: c.operation.version,
          claim: {
            id: c.current_claim.id,
            version: c.current_claim.version,
            item_id: c.approved.item_id,
            quantity: c.approved.quantity,
            unit: c.approved.unit,
          },
          options: p.items,
          site_warehouse_id: p.site_warehouse_id ?? null,
          has_next_page: p.next_cursor !== null,
          checked_at: p.server_time,
          source_label: 'Stock you can use',
          reserve: c.capabilities.reserve,
          reference_required: true,
          binding: physicalStockBasis(p),
        }
      : null;
  });
  /** The batch held for the family is past its date (25 Dec 2026): it can't be released, and the page says what can be done. */
  readonly heldExpired = computed(() => {
    const c = this.context();
    return c.reservation?.state === 'active' && batchExpired(c.reservation.lot, c.server_time);
  });
  readonly receiptValid = computed(() => {
    const c = this.context(),
      p = c.approved.unit.precision,
      issued = c.release?.quantity,
      values = [this.usable(), this.damaged(), this.missing()];
    if (!issued || values.some((v) => !exactDecimalValid(v, p, true)) || !exactDecimalValid(issued, p)) return false;
    const a = (v: string) => {
      const [w, f = ''] = v.split('.');
      return BigInt(w + f.padEnd(p, '0'));
    };
    if (values.reduce((s, v) => s + a(v), 0n) !== a(issued)) return false;
    return (
      c.approved.policy.receipt.mode !== 'full_usable_only' ||
      (a(this.usable()) === a(issued) && a(this.damaged()) === 0n && a(this.missing()) === 0n)
    );
  });
  /**
   * Edge matrix J26 (24 Dec 2026): why the three receipt amounts can't be saved yet, in words: an empty box, a number the
   * unit can't take (2.5 packs, a space), or a sum that is not the quantity released. '' when they can.
   */
  readonly receiptProblem = computed(() => {
    const c = this.context(),
      p = c.approved.unit.precision,
      values = [this.usable(), this.damaged(), this.missing()];
    if (this.receiptValid()) return '';
    if (values.some((v) => !v.trim())) return 'Fill in all three amounts, using 0 where there are none.';
    if (values.some((v) => !exactDecimalValid(v, p, true)))
      return p === 0
        ? `Enter whole numbers of ${unitFor('2', c.approved.unit.unit_code)}, like 2 or 0, with no spaces.`
        : `Enter numbers with at most ${p} decimal places, like 2 or 0, with no spaces.`;
    if (c.approved.policy.receipt.mode === 'full_usable_only' && exactDecimalValid(this.usable(), p, true))
      return 'Damaged and missing must be 0 for this program.';
    return 'The three amounts do not add up to the quantity released yet.';
  });
  /** S8 (25 Dec 2026): the amounts are marked wrong once all three are typed and still can't be saved, not while one is empty. */
  readonly receiptWrong = computed(() => !!this.receiptProblem() && [this.usable(), this.damaged(), this.missing()].every((v) => v.trim()));
  /**
   * Edge matrix J27 and I34 (24 Dec 2026): why "When it happened" can't be used, in words, before anything is sent: it
   * is in the future, or before the step it follows (the server's rule: the same second is allowed). '' when it can.
   */
  readonly timeProblem = computed(() => {
    const k = this.kind(),
      c = this.context(),
      typed = this.occurredAt();
    if (!this.physicalEvent() || !typed) return '';
    const at = reliefTimeFromPHT(typed);
    if (!at) return 'Enter the whole date and time in When it happened.';
    if (Date.parse(at) > stepLatest(c, this.now())) return "When it happened can't be in the future. Press Now if it happened just now.";
    const prior =
      k === 'release'
        ? c.reservation?.created_at
        : k === 'deliver'
          ? c.release?.occurred_at
          : (c.delivery?.occurred_at ?? c.release?.occurred_at);
    const floor = prior ? Math.floor(Date.parse(prior) / 1000) * 1000 : NaN;
    if (Date.parse(at) < floor)
      return `When it happened can't be before the step it follows, ${dateTime(new Date(floor).toISOString())}. Check the time.`;
    return '';
  });
  readonly canSubmit = computed(() => {
    const k = this.kind(),
      c = this.context();
    if (!k || this.locked() || !this.reviewed() || !c.capabilities[k].allowed || !textValid(this.citizenReason(), false)) return false;
    if (k === 'cancel') return !c.release && textValid(this.reason()) && textValid(this.citizenReason());
    if (k === 'expire')
      return !c.release && !!c.reservation && c.reservation.state === 'active' && c.reservation.due && textValid(this.source());
    if (k === 'resolve_variance') return !!c.receipt && c.variance?.state === 'follow_up_pending' && textValid(this.source());
    const at = reliefTimeFromPHT(this.occurredAt());
    if (!this.physical() || !textValid(this.source()) || !at || this.timeProblem()) return false;
    if (k === 'release') return !!c.reservation && c.reservation.state === 'active' && !c.reservation.due && !this.heldExpired();
    if (k === 'deliver') return !!c.release;
    return (
      !!c.release &&
      (!c.approved.policy.delivery.distinct_record_required || !!c.delivery) &&
      this.receiptValid() &&
      c.recipients.some((r) => r.member_id === this.recipient())
    );
  });
  /** N2 (25 Dec 2026): what the grey button still waits for, in the form's order. A wrong time or amount says so at its box. */
  readonly stepBlocker = computed(() => {
    const k = this.kind();
    if (!k || this.locked() || !this.context().capabilities[k].allowed || this.canSubmit()) return '';
    if (k === 'cancel' && !this.reason().trim()) return 'Write the staff reason for cancelling.';
    if (this.physicalEvent() && !this.occurredAt()) return 'Fill in when it happened.';
    if (this.timeProblem() || (k === 'release' && this.heldExpired())) return '';
    if (k === 'receive' && !this.recipient()) return 'Choose the family member who received it.';
    if (k === 'receive' && this.receiptProblem()) return '';
    if (k !== 'cancel' && !this.source().trim()) return 'Write the proof, such as a logbook page or form.';
    if (k === 'cancel' && !this.citizenReason().trim()) return 'Write the reason the resident will see.';
    if (this.physical() && this.reviewed()) return '';
    if (this.physicalEvent()) return 'Tick the box to say you saw it happen and checked the records.';
    return this.reviewed() ? '' : 'Tick the box to say you checked the records.';
  });
  /** 28 Dec 2026: one tick for a step that happened; its words name all that was checked, and the server is sent both. */
  setChecked(on: boolean) {
    this.reviewed.set(on);
    this.physical.set(on && this.physicalEvent());
  }
  /** The person typed or chose something here; what the form opens with (times, amounts, the only member) is not theirs. */
  private mine = false;
  private entered(): unknown[] | null {
    if (!this.mine) return null;
    const at = [this.kind(), this.source(), this.reason(), this.citizenReason(), this.occurredAt(), this.recipient()];
    return [...at, this.usable(), this.damaged(), this.missing(), this.handLot(), this.handRecipient()];
  }
  // The stamp leaves out the time-bound binding and read times, so a renewal keeps the entries (F-3b).
  constructor() {
    typedPart(() => this.entered());
    effect(() => {
      const c = this.context(),
        identity = JSON.stringify([c.actor, c.intake.id]),
        stamp = physicalBasis(c);
      untracked(() => {
        this.since = Date.now();
        if (identity !== this.identity) {
          this.identity = identity;
          this.clear();
          this.baseline = stamp;
          this.reviewedContext.set(c);
          return;
        }
        if (stamp !== this.baseline) {
          this.reviewed.set(false);
          this.physical.set(false);
          if (this.dirty()) {
            this.changed.set(true);
            return;
          }
          this.clear();
          this.baseline = stamp;
          this.reviewedContext.set(c);
        }
      });
    });
    effect(() => {
      this.busy();
      this.blocked();
      this.conflict();
      this.uncertain();
      untracked(() => {
        this.reviewed.set(false);
        this.physical.set(false);
      });
    });
  }
  private clear() {
    this.mine = false;
    this.kind.set('');
    this.source.set('');
    this.reason.set('');
    this.citizenReason.set('');
    this.occurredAt.set('');
    this.recipient.set('');
    this.usable.set('');
    this.damaged.set('');
    this.missing.set('');
    this.physical.set(false);
    this.reviewed.set(false);
    this.dirty.set(false);
    this.changed.set(false);
  }
  private stamp() {
    return physicalBasis(this.context());
  }
  /** Take the current records for review and keep the entries; the checks must be ticked again (F-3b). */
  adopt() {
    if (this.busy() || this.uncertain() || this.conflict()) return;
    const k = this.kind();
    this.baseline = this.stamp();
    this.reviewedContext.set(this.context());
    this.changed.set(false);
    this.reviewed.set(false);
    this.physical.set(false);
    if (k && !this.context().capabilities[k].allowed) this.kind.set('');
  }
  // Improvements (14 Dec 2026): "Hand over now" for a family at the counter: one confirmation saves the reservation, the
  // release and the family's full usable receipt (`ReliefPhysicalModel.handOver`). Offered only where `handOverBlockers`
  // finds nothing; deliveries, damaged or missing items keep the separate steps.
  readonly handLot = signal('');
  readonly handRecipient = signal('');
  readonly handSource = signal('');
  readonly handSeen = signal(false);
  readonly handBlockers = computed(() => handOverBlockers(this.context()));
  /** Said before anything is held (25 Dec 2026): why "Hand over now" is not offered here, and what to do. */
  readonly handWhy = computed(() => {
    const c = this.context();
    return !c.reservation && c.capabilities.reserve.allowed ? this.handBlockers().join(' ') : '';
  });
  /**
   * The batches that can cover the approved amount, the one that expires first at the top (first expiry, first out,
   * 19 Dec 2026). Batches that do not expire come after the dated ones; equal dates keep the server's order.
   */
  readonly handRows = computed(() => {
    const s = this.stock();
    return s ? firstExpiryFirst(s.options.filter((r) => stockChoiceReservable(r, s.claim, s.checked_at))) : [];
  });
  private readonly handRow = computed(() =>
    this.handRows().some((r) => batchKey(r) === this.handLot())
      ? (this.options()?.items.find((r) => batchKey(r) === this.handLot()) ?? null)
      : null,
  );
  /** Where the hand-out starts: the warehouse this person last used on this device, or the one the operation's plan names. */
  readonly startWarehouse = computed(() => deskWarehouse(this.context().actor.person_id, this.options()?.site_warehouse_id));
  /** Why another batch is chosen than before, in words, so nobody takes the packs from the wrong shelf (28 Dec 2026). */
  readonly handNote = signal('');
  /** The request the card was filled in for, and whether the batch is the person's own choice. */
  private handFor = '';
  private ownBatch = false;
  private handName = '';
  /**
   * The batch to use first: from the start warehouse when it has one, otherwise the one that expires first anywhere. A batch
   * the person chose stays while it can still be given. When the chosen one can't any more, the next is chosen, said, and
   * ticked again. Only batches that can be given today and cover the amount are in `rows`.
   */
  private chooseBatch(rows: readonly PhysicalStockSelectionView['options'][number][]) {
    const now = this.handLot(),
      still = rows.some((r) => batchKey(r) === now);
    if (now && still && this.ownBatch) return;
    const start = this.startWarehouse(),
      first = rows.find((r) => r.warehouse.id === start) ?? rows[0],
      next = first ? batchKey(first) : '';
    const none = first && first.warehouse.id !== start ? this.noneAt(start) : '';
    if (next === now) {
      // The last batches have come: only now is it known that the start warehouse has none to give.
      if (none && !this.handNote()) this.handNote.set(`${none} Chosen now: ${this.handName}.`);
      return;
    }
    const gone = !!now && !still,
      name = first ? `${batchName(first.lot_label)} from ${first.warehouse.label}` : '';
    this.handNote.set(
      !first
        ? ''
        : gone
          ? `The stock changed: ${this.handName || 'the batch chosen before'} can’t be given to this family any more. Chosen now: ${name}. Check it, then tick the box.`
          : none
            ? `${none} Chosen now: ${name}.`
            : '',
    );
    if (now) this.handSeen.set(false);
    this.ownBatch = false;
    this.handName = name;
    this.handLot.set(next);
  }
  /** Every batch is in, or no more are read by themselves. */
  private readonly stockSettled = computed(() => {
    const p = this.options();
    return !p?.next_cursor || this.stockStopped() || p.items.length >= BATCHES;
  });
  /**
   * That the start warehouse has no batch to give today, and why when every one of its batches says so: 500 packs can be
   * there and all be expired or on hold (28 Dec 2026). '' while batches are still being read, or when it has none listed.
   */
  private noneAt(warehouse: string): string {
    const s = this.stock(),
      its = s?.options.filter((r) => r.warehouse.id === warehouse) ?? [];
    if (!s || !its.length || !this.stockSettled()) return '';
    const p = s.claim.unit.precision,
      need = toUnits(s.claim.quantity, p) ?? 0n,
      why = [
        ...new Set(
          its.map((r) =>
            r.opening !== 'declared' || r.recorded_available === null
              ? 'not counted yet'
              : batchExpired(r, s.checked_at)
                ? 'expired'
                : r.expiry_kind === 'unknown'
                  ? 'expiry date not recorded'
                  : (toUnits(r.recorded_available, p) ?? need) < need
                    ? 'too little is free, not counting what is on hold'
                    : '',
          ),
        ),
      ],
      because = why.includes('') ? '' : ` (${why.join('; ')})`,
      label = its[0]!.warehouse.label;
    return s.has_next_page
      ? `None of the batches read so far from ${label} can be given today${because}.`
      : `${label} has no batch that can be given today${because}.`;
  }
  /**
   * Hand over now starts with the batch that expires first and the only family member chosen (owner, 17 Dec 2026;
   * relief plan, 19 Dec 2026: first expiry, first out). Staff can still choose another batch. Relief stage C: from the
   * warehouse the operation's plan names for the family's barangay, when it has a batch to give; and since 28 Dec 2026
   * from the one this person last used here (`startWarehouse`).
   */
  private readonly handDefaults = effect(() => {
    const rows = this.handRows(),
      read = !!this.stock(),
      id = this.context().intake.id,
      people = this.context().recipients,
      prefer = this.preferRecipient(),
      person = this.context().actor.person_id;
    this.stockSettled();
    untracked(() => {
      if (id !== this.handFor) {
        // Another family on the same page: nothing chosen for the last one stays.
        if (this.handFor) this.clearHand();
        this.handFor = id;
      }
      if (read) this.chooseBatch(rows);
      // FI-13: the person the relief QR names comes first, so staff don't pick them again after a scan.
      if (!this.handRecipient()) {
        const pick = people.find((r) => r.member_id === prefer) ?? (people.length === 1 ? people[0] : undefined);
        if (pick) this.handRecipient.set(pick.member_id);
      }
      // FI-13: the proof typed for the last family ("Logbook page 12") stays for the next one in this session.
      if (!this.handSource()) this.handSource.set(keptProof(person));
    });
  });
  /**
   * FI-13: the batches are read as soon as the hand-over card shows, so a family at the counter needs no extra press.
   * Once per request: if the read fails, "Choose the stock batch" tries again.
   */
  private stockAskedFor = '';
  private readonly autoStock = effect(() => {
    const id = this.context().intake.id,
      offered = !this.handBlockers().length && !this.stepwise(),
      have = !!this.stock(),
      locked = this.locked();
    untracked(() => {
      if (!offered || have || locked || this.stockAskedFor === id) return;
      this.stockAskedFor = id;
      this.action.emit({ kind: 'stock_load' });
    });
  });
  /**
   * 28 Dec 2026: the server lists the batches 20 at a time and not by their date, so the one that expires first can be on a
   * later page. The rest are read by themselves, before anyone relies on the choice. Once that failed, a press tries again.
   */
  private readonly restOfStock = effect(() => {
    const p = this.stock() ? this.options() : null,
      more = !!p?.next_cursor && !this.stockSettled() && this.context().capabilities.reserve.allowed,
      locked = this.locked();
    untracked(() => {
      if (more && !locked) this.action.emit({ kind: 'stock_more' });
    });
  });
  readonly canHandOver = computed(
    () =>
      !this.locked() &&
      !this.handBlockers().length &&
      !!this.handRow()?.selection_binding &&
      this.context().recipients.some((r) => r.member_id === this.handRecipient()) &&
      textValid(this.handSource()) &&
      this.handSeen(),
  );
  /** What the grey "Hand over now" still waits for (26 Dec 2026). With no batch to give, the line at the batch says so. */
  readonly handWaits = computed(() => {
    if (this.locked() || this.canHandOver() || !this.handRows().length) return '';
    if (!this.handRow()) return 'Choose the batch you are handing out.';
    if (!this.context().recipients.some((r) => r.member_id === this.handRecipient())) return 'Choose the family member who receives it.';
    if (!this.handSource().trim()) return 'Write the proof, such as a logbook page or form.';
    return this.handSeen() ? '' : 'Tick the box to say the family is here and you checked who receives it.';
  });
  /** A batch's expiry for the batch list: "expires 10 Jan 2027", "expiry not recorded" or "does not expire". */
  expiry(r: { expiry_kind: string; expires_on: string | null }) {
    if (r.expiry_kind === 'known' && r.expires_on) return 'expires ' + fmtDate(r.expires_on + 'T00:00:00+08:00');
    return r.expiry_kind === 'unknown' ? 'expiry not recorded' : 'does not expire';
  }
  setHand(field: 'lot' | 'recipient' | 'source', value: string) {
    if (this.locked()) return;
    (field === 'lot' ? this.handLot : field === 'recipient' ? this.handRecipient : this.handSource).set(value);
    if (field === 'source') keepProof(this.context().actor.person_id, value);
    // The proof is kept for this session (FI-13), so leaving doesn't lose it.
    else this.mine = true;
    if (field === 'lot') {
      const row = this.handRow();
      this.ownBatch = true;
      this.handName = row ? `${batchName(row.lot_label)} from ${row.warehouse.label}` : '';
      this.handNote.set('');
    }
    this.handSeen.set(false);
  }
  private clearHand() {
    this.handLot.set('');
    this.handRecipient.set('');
    this.handSource.set(keptProof(this.context().actor.person_id));
    this.handSeen.set(false);
    this.handNote.set('');
    this.ownBatch = false;
    this.handName = '';
    this.stepwise.set(false);
  }
  handOverNow() {
    if (!this.canHandOver()) return;
    const c = this.context(),
      row = this.handRow()!,
      person = c.recipients.find((r) => r.member_id === this.handRecipient())!,
      source = this.handSource().trim();
    this.action.emit({
      kind: 'handover',
      reserve: {
        ...this.expected(),
        lot_id: row.lot_id,
        expected_lot_version: row.lot_version,
        warehouse_id: row.warehouse.id,
        expected_warehouse_version: row.warehouse.version,
        expected_item_version: c.approved.unit.item_version,
        unit: structuredClone(c.approved.unit),
        quantity: c.approved.quantity,
        selection_binding: row.selection_binding!,
        source,
      },
      at: {
        source,
        recipient: { member_id: person.member_id, identity_fingerprint: person.identity_fingerprint },
      },
    });
  }
  acknowledgeRecorded() {
    const steps = this.stepwise();
    this.clearHand();
    // A step saved in the step-by-step list stays in that list.
    this.stepwise.set(steps);
    this.clear();
    this.baseline = this.stamp();
    this.reviewedContext.set(this.context());
  }
  /** Flow 3 (16 Dec 2026): amounts as plain numbers, the app's word for the stage, and the one step that is next. */
  protected readonly q = plainQty;
  /** Review run 3 (19 Dec 2026): "100 packs", "1 pack". */
  protected readonly qu = qtyUnit;
  protected readonly familyTitle = familyTitle;
  protected readonly unitFor = unitFor;
  /**
   * Set once the person chose “Hold it for later, or record damaged items”: the page then shows only the step-by-step list,
   * not the all-at-once card. 28 Dec 2026: before that both stood on one page, and testers filled in two forms for one pack.
   */
  readonly stepwise = signal(false);
  /**
   * Review run 3 (19 Dec 2026): while "Do all three steps at once" is offered, it holds the one green button; the
   * step-by-step buttons are plain, so the one-confirmation path is the obvious one.
   */
  protected readonly oneGo = computed(() => !this.handBlockers().length && !this.stepwise());
  protected readonly appWord = reliefAppWord;
  /** Stock is held for the family, or already left with it. A hold that ended and was freed holds nothing. */
  readonly held = computed(() => {
    const c = this.context();
    return !!c.reservation && (c.reservation.state === 'active' || !!c.release);
  });
  readonly nextKind = computed<T.B2Kind | null>(() => {
    const c = this.context();
    if (c.cancellation || c.receipt) return null;
    if (!this.held()) return 'reserve';
    if (!c.release) return 'release';
    if (!c.delivery && c.approved.policy.delivery.distinct_record_required) return 'deliver';
    return 'receive';
  });
  /**
   * Why the next step's button is grey (25 Dec 2026); '' when it can be pressed. Inside the request page and the QR desk the
   * list of closed steps is not shown, so nobody was told that another person must release. A closed hold says why below.
   */
  readonly nextWhy = computed(() => {
    const c = this.context(),
      k = this.nextKind();
    if (!k || k === 'reserve') return '';
    if (k === 'release' && this.heldExpired()) return HELD_BATCH_EXPIRED;
    if (c.capabilities[k].allowed) return '';
    // The approval can't be handed out as it stands: the note above the steps says so.
    if (k === 'release' && this.approvalNotes().length) return '';
    if (k === 'release' && c.reservation?.due) return 'This hold has ended. Free the stock, or cancel the relief.';
    const reasons = c.capabilities[k].reasons.map((r) => reasonText(r.code, physicalPermissions[k]));
    return anotherPersonFor(c, k) || [...new Set(reasons)].join(' ') || reasonText('PHYSICAL_ACTION_UNAVAILABLE');
  });
  /** The step-by-step list instead of the one press, and back. */
  openSteps() {
    if (this.locked()) return;
    this.stepwise.set(true);
    if (!this.stock()) this.action.emit({ kind: 'stock' });
    this.reveal('handout-progress');
  }
  closeSteps() {
    if (this.locked()) return;
    this.stepwise.set(false);
    this.reveal('handout-now');
  }
  /** Reserve stock: show the batches that can cover the approved amount, under "Stock held for this family". */
  goReserve() {
    if (this.locked()) return;
    this.stepwise.set(true);
    if (!this.stock()) this.action.emit({ kind: 'stock' });
    this.reveal('handout-stock');
  }
  /** Open the next step's form under "Record a step". */
  goStep(kind: FormKind) {
    this.choose(kind);
    this.reveal('handout-form');
  }
  private reveal(id: string) {
    setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }
  choose(kind: FormKind) {
    if (this.locked() || !this.context().capabilities[kind].allowed) return;
    this.clear();
    this.kind.set(kind);
    // Owner (17 Dec 2026, "fill in what can be"): the time starts at now, the only family member is chosen, and a
    // receipt starts as everything released, usable. Staff change only what differs, then tick the checks.
    if (['release', 'deliver', 'receive'].includes(kind)) {
      this.occurredAt.set(reliefLocalTime(new Date(stepStart(this.context(), this.now())).toISOString()));
      // The proof typed for the last family, as on Hand over now.
      this.source.set(keptProof(this.context().actor.person_id));
    }
    const people = this.context().recipients,
      prefer = people.find((r) => r.member_id === this.preferRecipient());
    if (prefer) this.recipient.set(prefer.member_id);
    else if (people.length === 1) this.recipient.set(people[0]!.member_id);
    const issued = this.context().release?.quantity;
    if (kind === 'receive' && issued) {
      this.usable.set(issued);
      this.damaged.set('0');
      this.missing.set('0');
    }
    this.dirty.set(true);
    this.baseline = this.stamp();
    this.reviewedContext.set(this.context());
  }
  update(field: 'source' | 'reason' | 'citizenReason' | 'occurredAt' | 'recipient' | 'usable' | 'damaged' | 'missing', value: string) {
    if (this.locked()) return;
    this[field].set(value);
    this.mine = true;
    this.dirty.set(true);
    this.reviewed.set(false);
    this.physical.set(false);
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  private expected() {
    const c = this.context();
    return {
      expected_intake_version: c.intake.version,
      expected_operation_version: c.operation.version,
      expected_claim_id: c.current_claim.id,
      expected_claim_version: c.current_claim.version,
      expected_physical_version: c.physical.version,
      expected_decision_id: c.approved.decision.id,
      expected_decision_version: c.approved.decision.version,
      expected_binding: c.binding,
    };
  }
  stockAction(intent: StockSelectionIntent) {
    if (intent.kind !== 'reserve') {
      this.action.emit({ kind: intent.kind === 'load_more' ? 'stock_more' : intent.kind === 'refresh' ? 'stock' : intent.kind });
      return;
    }
    const c = this.context(),
      p = this.options(),
      f = intent.fields,
      row = p?.items.find((r) => r.lot_id === f.lot_id && r.warehouse.id === f.warehouse_id),
      claim = this.stock()?.claim;
    // The bindings may have renewed since this choice was read; the model re-reads them just before sending (F-3b).
    if (
      this.locked() ||
      !c.capabilities.reserve.allowed ||
      !p ||
      !sameOperationValue(p.actor, c.actor) ||
      !row ||
      !claim ||
      !stockChoiceReservable(row, claim, p.server_time) ||
      f.expected_intake_version !== c.intake.version ||
      f.expected_operation_version !== c.operation.version ||
      f.claim_id !== c.current_claim.id ||
      f.expected_claim_version !== c.current_claim.version ||
      row.expected_claim_version !== c.current_claim.version ||
      f.expected_lot_version !== row.lot_version ||
      f.item_id !== c.approved.item_id ||
      f.quantity !== c.approved.quantity ||
      !sameOperationValue(f.unit, c.approved.unit) ||
      !f.reference?.trim() ||
      !textValid(f.reference) ||
      !row.selection_binding
    )
      return;
    keepProof(c.actor.person_id, f.reference.trim());
    this.action.emit({
      kind: 'reserve',
      fields: {
        ...this.expected(),
        lot_id: row.lot_id,
        expected_lot_version: row.lot_version,
        warehouse_id: row.warehouse.id,
        expected_warehouse_version: row.warehouse.version,
        expected_item_version: c.approved.unit.item_version,
        unit: structuredClone(c.approved.unit),
        quantity: c.approved.quantity,
        selection_binding: row.selection_binding,
        source: f.reference.trim(),
      },
    });
  }
  submit() {
    if (!this.canSubmit()) return;
    const c = this.context(),
      k = this.kind(),
      base = this.expected(),
      safe = this.citizenReason().trim() || null,
      source = this.source().trim();
    if (k === 'cancel') {
      this.action.emit({
        kind: k,
        fields: {
          ...base,
          expected_reservation: c.reservation ? ref(c.reservation) : null,
          expected_lot_version: c.reservation?.lot.lot_version ?? null,
          reason: this.reason().trim(),
          citizen_reason: safe!,
        },
      });
      return;
    }
    if (k === 'expire') {
      this.action.emit({
        kind: k,
        fields: { ...base, expected_reservation: ref(c.reservation!), expected_lot_version: c.reservation!.lot.lot_version, source },
      });
      return;
    }
    if (k === 'resolve_variance') {
      this.action.emit({
        kind: k,
        fields: {
          ...base,
          expected_receipt: ref(c.receipt!),
          expected_variance: ref(c.variance!),
          resolution: { kind: 'acknowledged_no_stock_change', source, citizen_reason: safe },
        },
      });
      return;
    }
    const attestation = { physical_confirmed: true as const, occurred_at: reliefTimeFromPHT(this.occurredAt()), source };
    if (k === 'release') {
      this.action.emit({
        kind: k,
        fields: {
          ...base,
          ...attestation,
          expected_reservation: ref(c.reservation!),
          expected_lot_version: c.reservation!.lot.lot_version,
          unit: structuredClone(c.reservation!.lot.unit),
          quantity: c.reservation!.quantity,
        },
      });
      return;
    }
    if (k === 'deliver') {
      this.action.emit({
        kind: k,
        fields: {
          ...base,
          ...attestation,
          expected_release: ref(c.release!),
          unit: structuredClone(c.release!.unit),
          quantity: c.release!.quantity,
        },
      });
      return;
    }
    if (k === 'receive') {
      const recipient = c.recipients.find((r) => r.member_id === this.recipient())!;
      this.action.emit({
        kind: k,
        fields: {
          ...base,
          ...attestation,
          expected_release: ref(c.release!),
          expected_delivery: c.delivery ? ref(c.delivery) : null,
          recipient: { member_id: recipient.member_id, identity_fingerprint: recipient.identity_fingerprint },
          unit: structuredClone(c.release!.unit),
          issued_quantity: c.release!.quantity,
          usable_received_quantity: this.usable(),
          damaged_received_quantity: this.damaged(),
          missing_quantity: this.missing(),
          citizen_reason: safe,
        },
      });
    }
  }
}
