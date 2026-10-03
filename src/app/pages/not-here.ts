import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Shown in place of a record the person cannot open, or that is not there. Always offers a way on. */
@Component({
  selector: 'app-not-here',
  imports: [RouterLink],
  template: `
    <section class="card stack" style="gap: var(--s-2); max-width: 560px">
      <h1 style="font-size: var(--fs-xl); font-weight: 600">That {{ what() }} is not here</h1>
      <p class="muted">{{ why() }}</p>
      <a class="btn primary" [routerLink]="to()" style="align-self: flex-start">{{ label() }}</a>
    </section>
  `,
})
export class NotHere {
  /** What was asked for, in a word or two: "resident", "ID type". */
  readonly what = input.required<string>();
  readonly why = input('It may be outside your barangays or items, or the link may be wrong.');
  readonly to = input<string | (string | number)[]>('/');
  readonly label = input('Go to my first page');
}
