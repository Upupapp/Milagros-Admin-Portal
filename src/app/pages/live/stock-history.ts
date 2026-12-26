import { Component, input } from '@angular/core';
import { LedgerEntry, stockLedgerLabel, stockLedgerReason } from '../../core/relief-stock-api';
import { dateTime } from '../../core/dates';
import { plainQty, qtyUnit } from '../../core/relief-qty';

/**
 * A batch's stock history as one table: when each entry happened (and when it was saved), what happened and how
 * much, the on hand and held counts after it with what each was before, and the proof. Relief stock
 * and the stock correction page both show it (15 Dec 2026), so a batch's record reads the same wherever it opens.
 */
@Component({
  selector: 'app-stock-history',
  template: `
    <div class="hist">
      <table>
        <caption class="sr-only">
          Stock history of this batch
        </caption>
        <thead>
          <tr>
            <th scope="col">When it happened</th>
            <th scope="col">What happened</th>
            <th scope="col">On hand</th>
            <th scope="col">Held</th>
            <th scope="col">Proof</th>
          </tr>
        </thead>
        <tbody>
          @for (e of entries(); track e.movement_id) {
            <tr>
              <td>{{ when(e.occurred_at) }}<small>Saved {{ when(e.recorded_at) }}</small></td>
              <!-- Review run 3 (19 Dec 2026): a batch's first count says once, in its own row, that nothing was counted
                   before; the counts after it are not each marked "was not counted yet". -->
              <th scope="row">
                {{ movementLabel(e.kind) }}<small>{{ qu(e.quantity, e.unit.unit_code) }}</small>
                @if (e.before.on_hand === null) {
                  <small>Before this: not counted yet</small>
                }
              </th>
              <td data-label="On hand">
                <b>{{ q(e.after.on_hand) }}</b>
                @if (e.before.on_hand !== null && e.before.on_hand !== e.after.on_hand) {
                  <small>was {{ was(e.before.on_hand) }}</small>
                }
              </td>
              <td data-label="Held">
                {{ q(e.after.reserved) }}
                @if (e.before.reserved !== null && e.before.reserved !== e.after.reserved) {
                  <small>was {{ was(e.before.reserved) }}</small>
                }
              </td>
              <td data-label="Proof">
                {{ e.source }}
                @if (e.provider) {
                  <small>From {{ e.provider }}</small>
                }
                @if (e.reference) {
                  <small>Ref. {{ e.reference }}</small>
                }
                @if (reason(e); as r) {
                  <small>{{ r }}</small>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: [
    `:host{display:block;min-width:0}
    .hist{max-width:100%;overflow-x:auto;container:hist / inline-size}
    table{width:100%;min-width:34rem;border-collapse:collapse;font-size:var(--fs-sm)}
    th,td{text-align:left;vertical-align:top;padding:var(--s-2) var(--s-3);border-bottom:1px solid var(--line);font-size:var(--fs-sm);color:var(--text)}
    thead th{font-size:var(--fs-xs);font-weight:500;color:var(--muted)}tbody th{font-weight:500;width:32%}tbody tr{border-top:1px solid var(--line)}
    small{display:block;color:var(--muted);font-size:var(--fs-xs);font-weight:400}b{font-weight:500}
    /* In a narrow card a change is a short block, two facts to a line, not a table to scroll sideways (25 Dec 2026). */
    @container hist (max-width: 33rem){table{min-width:0}thead{display:none}tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2) var(--s-4);padding:var(--s-3) 0}
      tbody th,tbody td{width:auto;padding:0;border:0}tbody td:last-child{grid-column:1 / -1}td[data-label]::before{content:attr(data-label);display:block;color:var(--muted);font-size:var(--fs-xs)}}`,
  ],
})
export class StockHistory {
  readonly entries = input.required<readonly LedgerEntry[]>();
  readonly when = dateTime;
  readonly movementLabel = stockLedgerLabel;
  readonly reason = stockLedgerReason;
  /** Flow 3 (16 Dec 2026): amounts as plain numbers, "47" not "47.000". */
  readonly q = plainQty;
  /** Review run 3 (19 Dec 2026): "100 packs", "1 pack". */
  readonly qu = qtyUnit;
  /** A count before the batch's first count reads "not counted yet", not "Unknown". */
  was(value: string | null) {
    return value === null ? 'not counted yet' : plainQty(value);
  }
}
