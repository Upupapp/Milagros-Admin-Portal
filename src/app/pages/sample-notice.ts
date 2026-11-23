import { Component, inject, input } from '@angular/core';
import { AccessService } from '../core/access';

/**
 * Says a page shows the portal's built-in sample data, not the server's records. API builds only: a
 * local-mode build is sample data throughout and every banner already says "Sample data".
 * Owner, 23 Nov 2026: an API build never passes sample data off as live, so it does not open a page that only has
 * sample data (`sampleOnly`, `API_HIDDEN_SUBS`; PENDING.md item 1 lists them). The notice stays on those pages as a
 * safety net, in case one is reached by an address no guard covers.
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
  readonly detail = input('This page does not show live records yet.');
  protected readonly show = inject(AccessService).mode === 'api';
}
