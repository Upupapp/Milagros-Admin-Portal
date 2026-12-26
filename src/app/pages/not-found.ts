import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../core/ui';
import { OpenPages, STOP_CSS } from './open-pages';

@Component({
  selector: 'app-not-found',
  imports: [Icon, OpenPages, RouterLink],
  template: `
    <section class="card halt rise">
      <span class="pic" aria-hidden="true"><app-icon name="search" [size]="24" /></span>
      <div class="say">
        <h1>That page doesn't exist</h1>
        <p>The address may be mistyped, or the page was moved. Choose one of your pages, or search for what you need.</p>
      </div>
      <div class="acts"><a class="btn primary" routerLink="/">Go to my first page</a></div>
    </section>
    <app-open-pages />
  `,
  styles: STOP_CSS,
})
export class NotFound {}
