import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';

/**
 * Shown in place of a record the person cannot open, or that is not there. Always offers a way on. With `retryLabel`
 * (owner, 8 Dec 2026: "Try again") a second button asks the page to read the record again; the page does the read.
 */
@Component({
  selector: 'app-not-here',
  imports: [RouterLink, Icon],
  template: `
    <section class="card stack" style="gap: var(--s-2); max-width: 560px">
      <h1 style="font-size: var(--fs-xl); font-weight: 600">That {{ what() }} {{ unread() ? 'couldn’t be read just now' : 'is not here' }}</h1>
      <p class="muted">{{ why() }}</p>
      @if (can()) {
        <p>{{ can() }}</p>
      }
      <div class="wrap" style="gap: var(--s-2)">
        <a class="btn primary" [routerLink]="to()" style="align-self: flex-start">{{ label() }}</a>
        @if (retryLabel()) {
          <button type="button" class="btn" style="display: inline-flex; align-items: center; gap: var(--s-1)" [disabled]="retrying()" (click)="retry.emit()">
            <app-icon name="rotate" [size]="16" />{{ retrying() ? 'Reading…' : retryLabel() }}
          </button>
        }
      </div>
    </section>
  `,
})
export class NotHere {
  /** What was asked for, in a word or two: "resident", "ID type". */
  readonly what = input.required<string>();
  readonly why = input('It may be outside your barangays or items, or the link may be wrong.');
  /** Optional line on its own under the reason: what the person can open instead ("You can see contacts for: …"). */
  readonly can = input('');
  readonly to = input<string | (string | number)[]>('/');
  readonly label = input('Go to my first page');
  /** 30 Dec 2026: the read failed, so nothing is known about the record: it is not called "not here". */
  readonly unread = input(false);
  /** Optional second action that reads the record again ("Try again"); empty shows no button. */
  readonly retryLabel = input('');
  /** True while the page reads again: the button waits. */
  readonly retrying = input(false);
  readonly retry = output<void>();
}
