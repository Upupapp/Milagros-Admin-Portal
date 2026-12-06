import { Component, effect, input, output, signal } from '@angular/core';
import { ManilaPipe } from '../core/dates';
import { FormsModule } from '@angular/forms';
import { distributionSteps, distributionPhaseLabel, quantityLabel, stockValue } from '../core/relief-distribution-view';
import type { DistributionStep, DistributionView } from '../core/relief-distribution-view';
import { exactDecimalValid } from '../core/relief-stock-api';

/** Shared presentation, no API adapter or local stock/entitlement mutation. */
@Component({
  selector: 'app-relief-distribution-view',
  imports: [ManilaPipe, FormsModule],
  templateUrl: './relief-distribution-view.html',
  styleUrl: './relief-distribution-view.css',
})
export class ReliefDistributionView {
  readonly record = input.required<DistributionView>();
  readonly busy = input(false);
  readonly readonly = input(false);
  readonly error = input('');
  readonly uncertain = input<string | null>(null);
  readonly conflict = input(false);
  readonly step = signal<DistributionStep>('request');
  readonly action = output<{
    kind: 'submit' | 'verify' | 'approve' | 'decline' | 'reserve' | 'release' | 'deliver' | 'receive' | 'refresh' | 'compare' | 'recover';
    note?: string;
    approved_quantity?: string;
    citizen_reason?: string;
    usable_received?: string;
    damaged_received?: string;
    missing?: string;
    physical_confirmed?: boolean;
  }>();
  readonly usableReceived = signal('');
  readonly damagedReceived = signal('');
  readonly missingReceived = signal('');
  readonly citizenReason = signal('');
  readonly declineNote = signal('');
  readonly source = signal('');
  readonly physical = signal(false);
  readonly reviewed = signal(false);
  readonly proposedQuantity = signal('');
  readonly steps = distributionSteps;
  readonly phaseLabel = distributionPhaseLabel;
  readonly quantity = quantityLabel;
  readonly count = stockValue;
  constructor() {
    effect(() => {
      this.record();
      this.readonly();
      this.uncertain();
      this.conflict();
      this.source.set('');
      this.physical.set(false);
      this.reviewed.set(false);
      this.proposedQuantity.set('');
      this.citizenReason.set('');
      this.declineNote.set('');
      this.clearReceipt();
    });
  }
  open(step: DistributionStep) {
    this.step.set(step);
    this.source.set('');
    this.physical.set(false);
    this.reviewed.set(false);
    this.proposedQuantity.set('');
    this.citizenReason.set('');
    this.declineNote.set('');
    this.clearReceipt();
  }
  private clearReceipt() {
    this.usableReceived.set('');
    this.damagedReceived.set('');
    this.missingReceived.set('');
  }
  receiptValid() {
    const precision = this.record().requested.precision,
      issued = this.record().receipt?.issued,
      values = [this.usableReceived(), this.damagedReceived(), this.missingReceived()];
    if (precision === null || !exactDecimalValid(issued, precision) || values.some((value) => !exactDecimalValid(value, precision, true)))
      return false;
    const atoms = (value: string) => {
      const [whole, fraction = ''] = value.split('.');
      return BigInt(whole + fraction.padEnd(precision, '0'));
    };
    return values.reduce((sum, value) => sum + atoms(value), 0n) === atoms(issued);
  }
  changeSource(value: string) {
    this.source.set(value);
    this.physical.set(false);
    this.reviewed.set(false);
  }
  checked(event: Event) {
    return (event.target as HTMLInputElement).checked;
  }
  locked() {
    return this.busy() || this.readonly() || !!this.uncertain() || this.conflict();
  }
  permitted(kind: 'submit' | 'verify' | 'approve' | 'decline' | 'reserve' | 'release' | 'deliver' | 'receive') {
    return !this.locked() && this.record().actions[kind].allowed;
  }
  approvalQuantityValid() {
    const precision = this.record().requested.precision;
    return precision !== null && exactDecimalValid(this.proposedQuantity(), precision);
  }
  send(kind: 'submit' | 'verify' | 'approve' | 'decline' | 'reserve' | 'release' | 'deliver' | 'receive') {
    const requirements = this.record().actions[kind],
      note = kind === 'decline' ? this.declineNote() : this.source();
    if (
      !this.permitted(kind) ||
      !this.reviewed() ||
      (kind === 'approve' && !this.approvalQuantityValid()) ||
      (kind === 'receive' && !this.receiptValid()) ||
      (kind === 'decline' && (!this.citizenReason().trim() || this.citizenReason().length > 2000)) ||
      (requirements.requires_note && !note.trim()) ||
      note.length > 2000 ||
      (requirements.requires_physical && !this.physical())
    )
      return;
    this.action.emit({
      kind,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(kind === 'approve' ? { approved_quantity: this.proposedQuantity() } : {}),
      ...(kind === 'decline' ? { citizen_reason: this.citizenReason().trim() } : {}),
      ...(kind === 'receive'
        ? { usable_received: this.usableReceived(), damaged_received: this.damagedReceived(), missing: this.missingReceived() }
        : {}),
      ...(requirements.requires_physical ? { physical_confirmed: true } : {}),
    });
  }
}
