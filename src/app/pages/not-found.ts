import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <section class="card stack rise" style="gap: 12px; max-width: 560px">
      <h1 style="font-size: 22px; font-weight: 600">That page doesn't exist</h1>
      <p style="font-size: 14px; line-height: 1.55; color: var(--text)">The address may be mistyped. Use the menu to find what you need.</p>
      <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
    </section>
  `,
})
export class NotFound {}
