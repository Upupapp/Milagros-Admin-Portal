import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { OverviewSection } from '../../core/overview';
import { OverviewController } from './overview-controller';
import { OverviewFrame } from './overview-frame';

/**
 * A section overview whose analytics endpoint is not built yet (D0): the frame, the filters and the "Open a section"
 * links work; no figure is shown, so nothing is guessed. Replaced page by page in D2 and D3.
 */
@Component({
  selector: 'app-pending-overview',
  imports: [OverviewFrame],
  template: `
    <app-overview-frame [section]="section" [ctl]="ctl">
      <section class="card wide" aria-labelledby="pending-h">
        <h2 id="pending-h">Figures</h2>
        <p role="status">The figures for this overview are not available yet: the server does not send them so far.</p>
      </section>
    </app-overview-frame>
  `,
  styles: `:host { display: block; } .wide { grid-column: 1 / -1; display: flex; flex-direction: column; gap: var(--s-2); } h2 { font-size: var(--fs-lg); font-weight: 600; }`,
})
export class PendingOverview {
  protected readonly section = inject(ActivatedRoute).snapshot.data['section'] as OverviewSection;
  protected readonly ctl = new OverviewController(this.section);
}
