import { Component, inject, input } from '@angular/core';
import { AccessService } from '../core/access';

/**
 * Says a page shows the portal's built-in sample data, not the server's records. API builds only: a
 * local-mode build is sample data throughout and every banner already says "Sample data".
 * Put it on each page that still opens its sample version in an API build (PENDING.md lists them).
 */
@Component({
  selector: 'app-sample-notice',
  template: `
    @if (show) {
      <p class="sample-notice" role="note"><b>Sample data, not live LGU records.</b> {{ detail() }}</p>
    }
  `,
  styles: `
    :host { display: contents; }
    .sample-notice { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    b { font-weight: 500; }
  `,
})
export class SampleNotice {
  /** What is not connected on this page, in a sentence. */
  readonly detail = input('This page is not connected to the server yet.');
  protected readonly show = inject(AccessService).mode === 'api';
}
