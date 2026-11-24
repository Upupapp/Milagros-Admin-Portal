import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { HouseholdRow, ResidentsApi, manilaDate } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { RegistryApi, canExportHouseholds } from '../../core/registry-api';
import { exportError, fileNameOf, saveBlob } from './export-buttons';

const LIMIT = 20;

/** Residents › Households from the server, a page at a time (v1.1.1 `next_cursor`), limited to the person's barangays. */
@Component({
  selector: 'app-live-households',
  imports: [PageFrame, RouterLink, Icon, ListState, CursorPager],
  template: `
    <app-page-frame [tab]="tab" active="households" title="Households" [desc]="desc" [live]="true" />
    <div class="toolbar rise">
      <label class="search">
        <span class="sr-only">Search households</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Family name, head or resident number" />
      </label>
    </div>
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="hh-h" [attr.aria-busy]="list.loading()">
      <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
        <h2 id="hh-h" class="sr-only">Households</h2>
        <span class="muted">{{ shown() }}</span>
        @if (canExport()) {
          <div class="wrap" style="gap: var(--s-1); align-items: center">
            <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('csv')"><app-icon name="download" [size]="14" />{{ busy() === 'csv' ? 'Preparing…' : 'Export CSV' }}</button>
            <button type="button" class="btn small" [disabled]="!!busy()" (click)="exportList('pdf')"><app-icon name="download" [size]="14" />{{ busy() === 'pdf' ? 'Preparing…' : 'Export PDF' }}</button>
          </div>
        }
      </div>
      @if (note()) { <p class="muted" role="status" style="margin: 0">{{ note() }}</p> }
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="households" [empty]="emptyText()" (retry)="list.retry()" />
      @if (list.items().length) {
        <div class="scroll-x">
          <table style="min-width: 640px"><caption class="sr-only">Households</caption>
            <thead><tr><th>Family</th><th>Head</th><th>Barangay</th><th>Members</th><th>Updated</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (h of list.items(); track h.id) {
                <tr>
                  <td><a class="link" [routerLink]="['/residents/household', h.id]">{{ h.family_name }} household</a></td>
                  <td>{{ h.head_name }} <span class="muted">{{ h.resident_no }}</span></td>
                  <td>{{ h.barangay }}</td>
                  <td>{{ h.members }}</td>
                  <td>{{ date(h.updated_at) }}</td>
                  <td style="text-align: right"><a class="btn small" [routerLink]="['/residents/household', h.id]">Open</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of households" (prev)="list.prev()" (next)="list.next()" />
    </section>
  `,
  styles: LIST_STYLES,
})
export class LiveHouseholds {
  private readonly access = inject(AccessService);
  private readonly api = inject(ResidentsApi);
  protected readonly tab = tabByKey('residents')!;
  protected readonly desc = pageFor('residents', 'households')?.desc ?? 'Households and the families in them.';
  private readonly registry = inject(RegistryApi);
  protected readonly canExport = computed(() => canExportHouseholds(this.access.current()));
  protected readonly busy = signal<'' | 'csv' | 'pdf'>('');
  protected readonly note = signal('');
  /** Esperanza's households list export (Kim, 24 Nov 2026): the households the person covers, top-bar barangay applied. */
  protected async exportList(format: 'csv' | 'pdf') {
    this.busy.set(format);
    this.note.set('');
    try {
      const f = this.access.scopeFilter();
      const r = await this.registry.exportList('households', format, { barangay: f === 'ALL' ? undefined : f });
      const name = fileNameOf(r.headers, `households.${format}`);
      saveBlob(r.blob, name);
      this.note.set(`Downloaded ${name}.`);
    } catch (e) {
      this.note.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly list = new RemoteList<HouseholdRow>(
    (cursor) =>
      this.api.households({
        q: this.query() || undefined,
        barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
        cursor,
        limit: LIMIT,
      }),
    LIMIT,
  );

  constructor() {
    effect(() => {
      this.query();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.list.reload());
    });
  }

  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }
  protected readonly shown = computed(() => {
    const t = this.list.total();
    return t === null ? '' : t + (t === 1 ? ' household' : ' households');
  });
  protected readonly emptyText = computed(() =>
    this.query() || this.access.scopeFilter() !== 'ALL'
      ? 'No household matches these filters.'
      : 'No households are recorded in your barangays yet.',
  );
  protected date = manilaDate;
}
