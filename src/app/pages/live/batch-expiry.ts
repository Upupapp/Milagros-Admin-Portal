import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiError, describeError, isStaleWrite } from '../../core/api-client';
import { realDate } from '../../core/dates';
import { ServerClock } from '../../core/server-clock';
import { noAnswer } from '../../core/lost-answer';
import { ReliefStockApi, type RecordExpiry, type StockLot } from '../../core/relief-stock-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { RELIEF_STYLES } from './relief-kit';

/** The form's labels by the server's field path, so a refused save names the field. */
const LABELS = { '/expiry_kind': 'Expiry', '/expires_on': 'Expiry date', '/reason': 'How you know' };

/**
 * A batch received before anyone knew its expiry (25 Dec 2026): on the batch's page, record the date once it is known.
 * Until then its stock can't be held, handed out or moved. The server keeps the first answer, so it is asked for once
 * and said plainly. Shown only where the server can do it (`record_expiry` on the batch).
 */
@Component({
  selector: 'app-batch-expiry',
  imports: [FormsModule],
  template: `
    <section class="rcard" aria-labelledby="be-h">
      <h2 id="be-h">Record when this batch expires</h2>
      <p>Until then its stock can’t be held, handed out or moved. Check the pack first: this is saved once and can’t be changed after.</p>
      @if (lot().record_expiry?.allowed) {
        <form class="befields" (ngSubmit)="save()">
          <label class="rfield"
            >Expiry<span class="req-mark" aria-hidden="true">*</span
            ><select name="be-kind" aria-required="true" [disabled]="fixed()" [ngModel]="kind()" (ngModelChange)="kind.set($event)">
              <option value="">Choose expiry</option>
              <option value="known">Has an expiry date</option>
              <option value="not_applicable">Doesn’t expire</option>
            </select></label
          >
          @if (kind() === 'known') {
            <label class="rfield"
              >Expiry date<span class="req-mark" aria-hidden="true">*</span
              ><input name="be-date" type="date" aria-required="true" [disabled]="fixed()" [ngModel]="date()" (ngModelChange)="date.set($event)"
            /></label>
          }
          <label class="rfield"
            >How you know<span class="req-mark" aria-hidden="true">*</span
            ><input
              name="be-reason"
              maxlength="500"
              aria-required="true"
              placeholder="For example, printed on the box"
              [disabled]="fixed()"
              [ngModel]="reason()"
              (ngModelChange)="reason.set($event)"
          /></label>
          @if (past()) {
            <p class="rnote warn wide" role="status">This date has already passed. The batch can’t be handed out or moved after you save it.</p>
          }
          @if (error()) {
            <p class="rnote bad wide" role="alert">{{ error() }}</p>
          }
          <div class="racts wide">
            <button type="submit" class="btn primary" [disabled]="busy() || !!missing().length">
              {{ busy() ? 'Saving…' : unsure() ? 'Check and save' : 'Save the expiry' }}
            </button>
            @if (missing().length && !busy()) {
              <span class="rhint">Fill in {{ missing().join(', ') }}.</span>
            }
          </div>
        </form>
      } @else {
        <p class="rhint">Someone assigned to this warehouse who can correct stock counts can record it.</p>
      }
    </section>
  `,
  styles: [
    RELIEF_STYLES,
    `
      /* The boxes share the row, two or three of them, so none leaves a gap; the notes and the button take a row each. */
      .befields { display: flex; flex-wrap: wrap; gap: var(--s-3); }
      .befields .rfield { flex: 1 1 14rem; }
      .befields .wide { flex: 1 1 100%; }
    `,
  ],
})
export class BatchExpiry {
  private readonly api = inject(ReliefStockApi);
  private readonly serverClock = inject(ServerClock);
  private readonly toasts = inject(Toasts);
  readonly lot = input.required<StockLot>();
  /** Saved, or someone else changed the batch: the page reads it again. */
  readonly changed = output<void>();
  readonly kind = signal<'' | 'known' | 'not_applicable'>('');
  readonly date = signal('');
  readonly reason = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  /** No clear answer came back: the same details are sent again until one does, so the boxes stay as sent. */
  readonly unsure = signal(false);
  readonly fixed = computed(() => this.busy() || this.unsure());
  readonly missing = computed(() => {
    const out: string[] = [];
    if (!this.kind()) out.push('Expiry');
    if (this.kind() === 'known' && !realDate(this.date())) out.push('Expiry date');
    if (!this.reason().trim()) out.push('How you know');
    return out;
  });
  readonly past = computed(() => this.kind() === 'known' && realDate(this.date()) && this.date() < this.serverClock.today());
  private sent: RecordExpiry | null = null;
  /** What was filled in asks once before it is lost; the batch's page hands the question to the router. */
  readonly typed = typedWork({
    read: () => ({ kind: this.kind(), date: this.date(), reason: this.reason() }),
    ask: 'This batch’s expiry isn’t saved. Leave this page and discard what you entered?',
  });

  async save() {
    const kind = this.kind();
    if (this.busy() || this.missing().length || !kind) return;
    const lot = this.lot(),
      body = (this.sent ??= {
        client_uuid: crypto.randomUUID(),
        expected_version: lot.lot_version,
        expiry_kind: kind,
        expires_on: kind === 'known' ? this.date() : null,
        reason: this.reason().trim(),
      });
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.recordExpiry(lot.lot_id, body);
      this.sent = null;
      this.unsure.set(false);
      this.typed.settled();
      this.toasts.success('Expiry saved.');
      this.changed.emit();
    } catch (e) {
      if (noAnswer(e)) {
        this.unsure.set(true);
        this.error.set(
          describeError(e) + ' It isn’t clear whether the expiry was saved. Press the button again to check: it is saved only once.',
        );
        return;
      }
      this.sent = null;
      this.unsure.set(false);
      if (e instanceof ApiError && e.code === 'RELIEF_EXPIRY_ALREADY_RECORDED') {
        this.typed.settled();
        this.toasts.info('Someone already recorded this batch’s expiry. It is shown under Stock now.');
        this.changed.emit();
      } else if (isStaleWrite(e)) {
        this.error.set('This batch’s stock changed a moment ago. What you typed is kept: check it, then save again.');
        this.changed.emit();
      } else this.error.set(describeError(e, LABELS));
    } finally {
      this.busy.set(false);
    }
  }
}
