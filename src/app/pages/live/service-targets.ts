import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { describeError } from '../../core/api-client';
import { BudgetChange, ProcessingDays, ProgrammeBudget, ServiceAnalyticsApi } from '../../core/service-analytics-api';
import { ConfirmDialog } from './live-bits';
import { Toasts } from '../../core/toast';
import { fmtDate } from '../../core/dates';
import { peso } from '../../core/money';

/** The server's limit, in centavos (₱10,000,000,000). */
const MAX_CENTAVOS = 1_000_000_000_000;
const LABELS = {
  processing_days_max: 'Processing time (working days)',
  amount_centavos: 'Amount (₱)',
  period_from: 'From',
  period_to: 'To',
};

/**
 * The two staff inputs the overviews read (API-DASHBOARDS §2.2), on a service's or program's own page, for its
 * managers only (Approve on the item, or Super Admin; Q-57 interim; the server checks it again):
 * - "Processing time (working days)" (Q-58): the target the Dokyu and Tulong overviews measure against. The catalogue's
 *   own "days" text is unchanged and is still what the app shows.
 * - Tulong only, "Budget" (Q-49): an amount for a period, optional. Every change is audited on the server.
 */
@Component({
  selector: 'app-service-targets',
  imports: [ConfirmDialog],
  template: `
    <section class="card stack" style="gap: var(--s-3)" aria-labelledby="tg-h">
      <h2 id="tg-h">Processing time for the overviews</h2>
      <p class="muted">The overviews use this number to measure lateness. Residents still read the {{ kind() === 'tulong' ? 'program' : 'document' }}'s own processing time above.</p>
      <p class="muted">Working days, Monday to Friday. Leave it blank for none.</p>
      @if (pd(); as p) {
        <div class="wrap row">
          <label class="field">Processing time (working days)<input type="number" min="0" max="365" step="1" inputmode="numeric" [value]="days()" (input)="days.set($any($event.target).value)" /></label>
          <button type="button" class="btn" [disabled]="busy()" (click)="saveDays(p)">Save processing time</button>
        </div>
        <p class="muted">{{ p.processing_days_max === null ? 'No number entered for the overviews.' : 'Now ' + p.processing_days_max + (p.processing_days_max === 1 ? ' working day' : ' working days') + (p.set_by ? ', set by ' + p.set_by + ' on ' + date(p.updated_at) : '') + '.' }}</p>
      } @else if (!pdError()) { <p class="muted" role="status">Loading the processing time…</p> }
      @if (pdError()) { <p class="note bad" role="alert">{{ pdError() }}</p> }

      @if (kind() === 'tulong') {
        <h2 id="bd-h">Budget</h2>
        <p class="muted">Optional. Shown on the Tulong overview as the budget, the cash released in its period and what remains.</p>
        @if (budgets(); as list) {
          @if (!list.length) { <p>No budget entered for this program.</p> }
          <ul class="plain">@for (b of list; track b.id) { <li>{{ range(b) }} · <b>{{ money(b.amount_centavos) }}</b> · set by {{ b.set_by }} on {{ date(b.updated_at) }}@if (b.note) { · Note: {{ b.note }} } <button type="button" class="btn small danger" [disabled]="busy()" (click)="toRemove.set(b)">Remove<span class="sr-only"> the budget for {{ range(b) }}</span></button></li> }</ul>
        }
        <div class="wrap row">
          <label class="field">Amount (₱)<span class="req-mark" aria-hidden="true">*</span><input type="number" aria-required="true" min="1" step="0.01" inputmode="decimal" [value]="amount()" (input)="amount.set($any($event.target).value)" /></label>
          <label class="field">From<span class="req-mark" aria-hidden="true">*</span><input type="date" aria-required="true" [value]="from()" (input)="from.set($any($event.target).value)" /></label>
          <label class="field">To<span class="req-mark" aria-hidden="true">*</span><input type="date" aria-required="true" [value]="to()" (input)="to.set($any($event.target).value)" /></label>
          <label class="field">Note (Optional)<input type="text" [maxLength]="200" [value]="note()" (input)="note.set($any($event.target).value)" aria-describedby="bd-note-count" /><span id="bd-note-count" class="muted">{{ note().length }} of 200</span></label>
          <button type="button" class="btn" [disabled]="busy()" (click)="saveBudget()">Save budget</button>
        </div>
        @if (bdError()) { <p class="note bad" role="alert">{{ bdError() }}</p> }
        @if (history().length) {
          <h3 class="hist">Changes</h3>
          <ul class="plain">@for (h of history(); track $index) { <li>{{ date(h.at) }} · {{ h.by }} · {{ range({ period: h.period }) }} · {{ h.action === 'removed' ? 'removed ' + amountOr(h.from_centavos) : amountOr(h.from_centavos) + ' → ' + amountOr(h.to_centavos) }}@if (h.note) { · Note: {{ h.note }} }</li> }</ul>
        }
      }
      @if (done()) { <p class="did-note" role="status">{{ done() }}</p> }
    </section>
    @if (toRemove(); as b) {
      <app-confirm-dialog title="Remove this budget?" confirmLabel="Remove the budget" [danger]="true" [busy]="busy()" (confirm)="removeBudget(b)" (cancel)="toRemove.set(null)">
        <p>The budget of {{ money(b.amount_centavos) }} for {{ range(b) }} leaves the Tulong overview. The change is kept in the history below.</p>
      </app-confirm-dialog>
    }
  `,
  styles: [
    `
    .row { gap: var(--s-2); align-items: flex-end; } .row .field { flex: 1 1 140px; }
    h2 { font-size: var(--fs-lg); font-weight: 600; } .hist { font-size: var(--fs-md); font-weight: 600; }
    .note { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); font-size: var(--fs-sm); } .note.bad { background: var(--rose-50); color: var(--rose); }
    .plain { margin: 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); } .plain b { font-weight: 500; color: var(--ink); }
  `,
  ],
})
export class ServiceTargets {
  private readonly api = inject(ServiceAnalyticsApi);
  private readonly toasts = inject(Toasts);
  readonly key = input.required<string>();
  readonly kind = input.required<'dokyu' | 'tulong'>();
  readonly pd = signal<ProcessingDays | null>(null);
  readonly budgets = signal<ProgrammeBudget[] | null>(null);
  /** v0.7: every change, newest first, from the audit log. */
  readonly history = signal<BudgetChange[]>([]);
  readonly note = signal('');
  /** The budget waiting for the person to confirm its removal. */
  readonly toRemove = signal<ProgrammeBudget | null>(null);
  protected amountOr(c: number | null) {
    return c === null ? 'no budget' : peso(c);
  }
  readonly days = signal('');
  readonly amount = signal('');
  readonly from = signal(new Date().getFullYear() + '-01-01');
  readonly to = signal(new Date().getFullYear() + '-12-31');
  readonly busy = signal(false);
  readonly pdError = signal('');
  readonly bdError = signal('');
  readonly done = signal('');
  protected readonly date = (iso: string | null) => fmtDate(iso);
  protected readonly money = peso;
  protected readonly range = (b: { period: { from: string; to: string } }) => fmtDate(b.period.from) + ' to ' + fmtDate(b.period.to);
  private readonly current = computed(() => this.key() + '|' + this.kind());

  constructor() {
    effect(() => {
      this.current();
      untracked(() => void this.load());
    });
  }
  private async load() {
    this.pdError.set('');
    this.bdError.set('');
    try {
      const p = await this.api.processingDays(this.key());
      this.pd.set(p);
      this.days.set(p.processing_days_max === null ? '' : String(p.processing_days_max));
    } catch (e) {
      this.pdError.set("Couldn't read the processing time. " + describeError(e));
    }
    if (this.kind() === 'tulong') {
      try {
        await this.readBudgets();
      } catch (e) {
        this.bdError.set("Couldn't read the budgets. " + describeError(e));
      }
    }
  }
  async saveDays(p: ProcessingDays) {
    const raw = this.days().trim();
    const n = raw === '' ? null : Number(raw);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 365)) {
      this.pdError.set('Enter a whole number of working days from 0 to 365, or leave it blank.');
      return;
    }
    this.busy.set(true);
    this.pdError.set('');
    this.done.set('');
    try {
      this.pd.set(await this.api.setProcessingDays(this.key(), n, p.version));
      this.done.set(
        n === null ? 'Processing time cleared.' : 'Processing time saved: ' + n + (n === 1 ? ' working day.' : ' working days.'),
      );
      this.toasts.success(this.done());
    } catch (e) {
      this.pdError.set(describeError(e, LABELS));
    } finally {
      this.busy.set(false);
    }
  }
  private async readBudgets() {
    const r = await this.api.budgets(this.key());
    this.budgets.set(r.items);
    this.history.set(r.history ?? []);
  }
  /** A budget entered by mistake (DELETE …/budget, audited on the server). */
  async removeBudget(b: ProgrammeBudget) {
    this.busy.set(true);
    this.bdError.set('');
    this.done.set('');
    try {
      await this.api.removeBudget(this.key(), b.period.from, b.version);
      await this.readBudgets();
      this.done.set('Budget removed for ' + this.range(b) + '.');
      this.toasts.success(this.done());
      this.toRemove.set(null);
    } catch (e) {
      this.bdError.set(describeError(e, LABELS));
    } finally {
      this.busy.set(false);
    }
  }
  async saveBudget() {
    const raw = this.amount().trim();
    const pesos = Number(raw);
    if (Number.isFinite(pesos) && Math.round(pesos * 100) > MAX_CENTAVOS) {
      this.bdError.set('Enter ₱10,000,000,000.00 or less.');
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || !(pesos > 0)) {
      this.bdError.set(
        raw && /^\d+\.\d{3,}$/.test(raw)
          ? 'Enter the amount in pesos and centavos, with at most two decimals.'
          : 'Enter an amount above ₱0.00.',
      );
      return;
    }
    if (Math.round(pesos * 100) > MAX_CENTAVOS) {
      this.bdError.set('Enter ₱10,000,000,000.00 or less.');
      return;
    }
    if (!this.from() || !this.to() || this.from() > this.to()) {
      this.bdError.set('Choose a start date on or before the end date.');
      return;
    }
    const same = this.budgets()?.find((b) => b.period.from === this.from());
    this.busy.set(true);
    this.bdError.set('');
    this.done.set('');
    try {
      const note = this.note().trim().slice(0, 200);
      await this.api.setBudget(this.key(), {
        period_from: this.from(),
        period_to: this.to(),
        amount_centavos: Math.round(pesos * 100),
        ...(note ? { note } : {}),
        ...(same ? { expected_version: same.version } : {}),
      });
      await this.readBudgets();
      this.done.set('Budget saved for ' + fmtDate(this.from()) + ' to ' + fmtDate(this.to()) + '.');
      this.toasts.success(this.done());
    } catch (e) {
      const code = (e as { code?: string }).code;
      this.bdError.set(
        code === 'BUDGET_PERIOD_OVERLAP'
          ? "This program already has a budget for part of that period. Choose dates that don't overlap it."
          : describeError(e, LABELS),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
