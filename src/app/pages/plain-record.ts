import { Component, computed, input } from '@angular/core';
import { plainRows } from '../core/plain-record';

/**
 * A saved record, someone's input or a history snapshot shown as plain words instead of raw JSON (E2E 11 Dec 2026).
 * The words come from `core/plain-record.ts`: ids and codes are left out, keys and values are said in words.
 */
@Component({
  selector: 'app-plain-record',
  template: `
    @if (rows().length) {
      <dl class="plain-record">
        @for (r of rows(); track $index) {
          <div class="pr-row" [class.pr-head]="!r.value" [style.padding-left]="'calc(var(--s-4) * ' + r.depth + ')'">
            <dt>{{ r.label }}</dt>
            @if (r.value) {
              <dd>{{ r.value }}</dd>
            }
          </div>
        }
      </dl>
    } @else {
      <p class="fine">{{ empty() }}</p>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .plain-record { margin: 0; display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    .pr-row { display: grid; grid-template-columns: minmax(8rem, 14rem) 1fr; gap: var(--s-1) var(--s-3); align-items: baseline; }
    .pr-row dt { color: var(--muted); }
    .pr-row dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
    .pr-head { grid-template-columns: 1fr; margin-top: var(--s-1); }
    .pr-head dt { color: inherit; font-weight: 500; }
  `,
})
export class PlainRecord {
  readonly value = input<unknown>(null);
  /** Shown when nothing in the record is for people to read (for example, only ids). */
  readonly empty = input('Nothing recorded.');
  readonly rows = computed(() => plainRows(this.value()));
}
