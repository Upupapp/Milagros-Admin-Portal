import { Component, computed, inject, signal } from '@angular/core';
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
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)"><h2 id="w-h">Waiting</h2><span class="muted">{{ rows().length }} open{{ only() === 'All' ? '' : ' in ' + only() }}</span></div>
      @if (tabs().length > 2) {
        <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Show one tab's work">
          @for (t of tabs(); track t) { <button type="button" class="filter" [class.on]="only() === t" [attr.aria-pressed]="only() === t" (click)="only.set(t); page.set(0)">{{ t }}</button> }
        </div>
      }
      <div class="scroll-x">
        <table style="min-width: 680px">
          <thead><tr><th>Record</th><th>Tab</th><th>Barangay</th><th>Status</th><th><span class="sr-only">Open</span></th></tr></thead>
          <tbody>
            @for (r of shown(); track r.slug + r.id) {
              <tr>
                <td><span style="font-weight: 500">{{ r.what }}</span><br /><span class="muted">{{ r.id }}</span></td>
                <td style="color: var(--slate)">{{ r.tabLabel }}</td>
                <td style="color: var(--slate)">{{ r.barangay }}</td>
                <td><span class="pill" [class]="'pill tone-' + tone(r.status)">{{ r.status }}</span></td>
                <td style="text-align: right">
                  <a class="btn small" [class.primary]="r.canAct" [routerLink]="r.page" [queryParams]="r.query">{{ r.canAct ? 'Open' : 'View' }}</a>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (pages() > 1) {
        <nav class="wrap" style="align-items: center; justify-content: flex-end; gap: var(--s-2)" aria-label="Pages of records">
          <span class="muted">{{ start() + 1 }} to {{ start() + shown().length }} of {{ rows().length }}</span>
          <button type="button" class="btn small" [disabled]="start() === 0" (click)="page.set(start() / 10 - 1)">Previous</button>
          <button type="button" class="btn small" [disabled]="start() + 10 >= rows().length" (click)="page.set(start() / 10 + 1)">Next</button>
        </nav>
      }
      @if (!rows().length) { <p class="muted" style="padding: var(--s-3); border-radius: var(--r-md); background: var(--green-50); color: var(--green)">Nothing is waiting on you.</p> }
      <p class="muted">"View" means you can see the record but your access has no action to take on it.</p>
    </section>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }
    .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; } .filter.on { border-color: var(--blue); background: var(--blue-50); color: var(--blue-800); font-weight: 500; }`,
})
export class WorkQueue {
  private readonly data = inject(PageData);
  protected readonly tab = tabByKey('dashboard')!;
  private readonly all = computed(() => this.data.workQueue());
  /** One tab at a time, ten to a page: the queue stays one scroll however much is waiting. */
  protected readonly only = signal('All');
  protected readonly page = signal(0);
  protected readonly tabs = computed(() => ['All', ...Array.from(new Set(this.all().map((r) => r.tabLabel)))]);
  protected readonly rows = computed(() => this.all().filter((r) => this.only() === 'All' || r.tabLabel === this.only()));
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / 10)));
  protected readonly start = computed(() => Math.min(this.page(), this.pages() - 1) * 10);
  protected readonly shown = computed(() => this.rows().slice(this.start(), this.start() + 10));
  protected readonly stats = computed(() => {
    const r = this.all();
    return [
      ['Open records', String(r.length), 'clock', 'gold'], ['I can act on', String(r.filter((x) => x.canAct).length), 'check', 'green'],
      ['View only', String(r.filter((x) => !x.canAct).length), 'doc', 'slate'], ['Across tabs', String(new Set(r.map((x) => x.tab)).size), 'layout', 'blue'],
    ];
  });
  protected tone = toneOf;
}
