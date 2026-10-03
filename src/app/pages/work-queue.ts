import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { tabByKey } from '../core/nav';
import { PageData } from '../core/page-data';
import { toneOf } from '../core/ui';
import { PageFrame } from './page-frame';

/** Everything still open across the queues this person can open, with a link to each record. */
@Component({
  selector: 'app-work-queue',
  imports: [PageFrame, RouterLink],
  template: `
    <app-page-frame [tab]="tab" active="my-work-queue" title="My work queue" [stats]="stats()"
      desc="Open records from every queue you can open, limited to your barangays and items. Finished records are left out." />
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="w-h">
      <div class="wrap" style="justify-content: space-between; align-items: center"><h2 id="w-h">Waiting</h2><span class="muted">{{ rows().length }} open</span></div>
      <div class="scroll-x">
        <table style="min-width: 680px">
          <thead><tr><th>Record</th><th>Tab</th><th>Barangay</th><th>Status</th><th><span class="sr-only">Open</span></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.tab + r.id) {
              <tr>
                <td><span style="font-weight: 500">{{ r.what }}</span><br /><span class="muted">{{ r.id }}</span></td>
                <td style="color: var(--slate)">{{ r.tabLabel }}</td>
                <td style="color: var(--slate)">{{ r.barangay }}</td>
                <td><span class="pill" [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span></td>
                <td style="text-align: right">
                  <a class="btn small" [class.primary]="r.canAct" [routerLink]="['/', r.tab, r.slug]" [queryParams]="{ open: r.id }">{{ r.canAct ? 'Open' : 'View' }}</a>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (!rows().length) { <p class="muted" style="padding: var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green)">Nothing is waiting on you.</p> }
      <p class="muted">"View" means you can see the record but your access has no action to take on it.</p>
    </section>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }`,
})
export class WorkQueue {
  private readonly data = inject(PageData);
  protected readonly tab = tabByKey('dashboard')!;
  protected readonly rows = computed(() => this.data.workQueue());
  protected readonly stats = computed(() => {
    const r = this.rows();
    return [
      ['Open records', String(r.length), 'clock', 'gold'], ['I can act on', String(r.filter((x) => x.canAct).length), 'check', 'green'],
      ['View only', String(r.filter((x) => !x.canAct).length), 'doc', 'slate'], ['Across tabs', String(new Set(r.map((x) => x.tab)).size), 'layout', 'blue'],
    ];
  });
  protected tone = toneOf;
}
