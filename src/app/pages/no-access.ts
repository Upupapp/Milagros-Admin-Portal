import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-no-access',
  imports: [RouterLink],
  template: `
    <section class="card stack rise" style="gap: var(--s-2); max-width: 560px">
      <h1 style="font-size: var(--fs-xl); font-weight: 600">You don't have access to this page</h1>
      <p style="font-size: var(--fs-md); line-height: 1.55; color: var(--text)">Your account was not given this tab or sub function. Ask the Super Admin to add it in Access control.</p>
      <a class="btn primary" routerLink="/" style="align-self: flex-start">Go to my first page</a>
    </section>
  `,
})
export class NoAccess {}
