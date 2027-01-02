import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FOUR_PS_LABEL, FOUR_PS_YEARS, MONTHS } from '../core/residents-api';
import { ServerClock } from '../core/server-clock';

/**
 * "4Ps member since" (testers, 2 Jan 2027): a year and, when the family remembers it, a month. Put it inside a form's grid
 * while "4Ps beneficiary" is ticked; its two boxes stand in the grid like any other two fields.
 *
 *   <app-four-ps-since [value]="form().four_ps_since" (change)="set('four_ps_since', $event)" />
 *
 * `value` is "2019", "2019-03" or null (also '' counts as none), and `change` gives the same back. The month waits for a
 * year, and only months that have come are offered, so what it gives is always something the server takes. `error` is the
 * server's own words about this field, when it refused it.
 */
@Component({
  selector: 'app-four-ps-since',
  styles: [
    `
      :host { display: contents; }
      .fps-line { grid-column: 1 / -1; margin: 0; font-size: var(--fs-sm); }
      .fps-line.bad { color: var(--rose); }
    `,
  ],
  template: `
    <label class="field">{{ label }}: year (Optional)<select name="four-ps-year" [disabled]="disabled()" [attr.aria-describedby]="line() ? 'fps-line' : null" (change)="$event.stopPropagation(); setYear($any($event.target).value)">
      <option value="" [selected]="!year()">Choose</option>
      @for (y of years(); track y) { <option [value]="y" [selected]="year() === y">{{ y }}</option> }
    </select></label>
    <label class="field">Month (Optional)<select name="four-ps-month" [disabled]="disabled() || !year()" (change)="$event.stopPropagation(); setMonth($any($event.target).value)">
      <option value="" [selected]="!month()">{{ year() ? 'Choose' : 'Choose the year first' }}</option>
      @for (m of months(); track m.value) { <option [value]="m.value" [selected]="month() === m.value">{{ m.label }}</option> }
    </select></label>
    @if (line(); as text) {
      <p id="fps-line" class="fps-line" [class.bad]="!!error()" role="status">{{ text }}</p>
    }
  `,
})
export class FourPsSince {
  private readonly clock = inject(ServerClock);
  readonly value = input<string | null | undefined>(null);
  readonly disabled = input(false);
  /** What the server said about this field, when it refused it. */
  readonly error = input('');
  /** The boxes' own `change` events stop inside this component, so a listener outside gets this one only. */
  readonly change = output<string | null>();

  protected readonly label = FOUR_PS_LABEL;
  private readonly today = computed(() => this.clock.today());
  private readonly parts = computed(() => /^(\d{4})(?:-(0[1-9]|1[0-2]))?$/.exec((this.value() ?? '').trim()));
  protected readonly year = computed(() => this.parts()?.[1] ?? '');
  protected readonly month = computed(() => this.parts()?.[2] ?? '');
  /** A year on the record that is not in the list (an older import) stays visible, so nobody loses it by opening the form. */
  protected readonly years = computed(() => {
    const list = FOUR_PS_YEARS(this.today()),
      y = this.year();
    return y && !list.includes(y) ? [y, ...list] : list;
  });
  protected readonly months = computed(() => MONTHS.filter((m) => this.came(this.year(), m.value) || m.value === this.month()));
  /** The month was taken away because it has not come yet in the year chosen after it. */
  private readonly cleared = signal('');
  protected readonly line = computed(() => this.error() || this.cleared());

  private came(year: string, month: string) {
    return year + '-' + month <= this.today().slice(0, 7);
  }
  protected setYear(y: string) {
    const m = this.month(),
      keep = !!y && !!m && this.came(y, m);
    this.cleared.set(
      y && m && !keep
        ? MONTHS[Number(m) - 1].label + ' ' + y + ' has not come yet, so the month is empty again. Choose it again if you know it.'
        : '',
    );
    this.change.emit(y ? y + (keep ? '-' + m : '') : null);
  }
  protected setMonth(m: string) {
    this.cleared.set('');
    const y = this.year();
    if (y) this.change.emit(m ? y + '-' + m : y);
  }
}
