import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService } from '../../core/access';
import { keepSearch } from '../../core/list-search';
import { sectorFromLink } from '../../core/sectors';
import { SectorClear } from '../sector-chips';
import { tabByKey } from '../../core/nav';
import { pageFor } from '../../core/pages';
import { RemoteList } from '../../core/remote-list';
import { HouseholdRow, ResidentsApi } from '../../core/residents-api';
import { Icon } from '../../core/ui';
import { BarangayPick, noBarangayYet } from '../barangay-pick';
import { PageFrame } from '../page-frame';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { RegistryApi, canExportHouseholds } from '../../core/registry-api';
import { exportError, fileNameOf, saveBlob } from './export-buttons';
import { LiveHouseholdPage } from './household-page';
import { SPLIT_STYLES } from './split-styles';
import { Toasts } from '../../core/toast';
import { exportFileName } from '../../core/file-names';

const LIMIT = 20;

/**
 * Residents › Households from the server, a page at a time (v1.1.1 `next_cursor`), limited to the person's barangays.
 * A split page (owner, 24 Nov 2026): compact household cards on the left, the chosen household in a panel on the right,
 * read and edited by the household page itself. The rows carry no vulnerability or validation field, so the board's
 * "Needs validation" tag is not shown.
 */
@Component({
  selector: 'app-live-households',
  imports: [PageFrame, Icon, ListState, CursorPager, LiveHouseholdPage, SectorClear, BarangayPick],
  template: `
    <app-page-frame [tab]="tab" active="households" title="Households" [desc]="desc" [live]="true">
      @if (canExport()) {
        <ng-container inBanner>
        <button type="button" class="btn light" [disabled]="!!busy()" (click)="exportList('csv')"><app-icon name="download" [size]="14" />{{ busy() === 'csv' ? 'Preparing…' : 'Export CSV' }}</button>
        <button type="button" class="btn light" [disabled]="!!busy()" (click)="exportList('pdf')"><app-icon name="download" [size]="14" />{{ busy() === 'pdf' ? 'Preparing…' : 'Export PDF' }}</button>
        </ng-container>
      }
    </app-page-frame>
    @if (note()) { <p class="muted" role="status" style="margin: 0">{{ note() }}</p> }
    <div class="split rise d2">
      <section class="side-list" aria-label="Households" [attr.aria-busy]="list.loading()">
        <!-- Owner (11 Dec 2026): no heading row; the search and the pager sit on the list's own top row. -->
        <div class="lhead">
          <label class="search">
            <span class="sr-only">Search households</span>
            <app-icon name="search" [size]="14" />
            <input type="search" [value]="searchText()" (input)="type($any($event.target).value)" placeholder="Family, head or resident no." />
          </label>
          <app-barangay-pick />
          @if (sector()) { <app-sector-clear [sector]="sector()" (cleared)="clearSector()" /> }
          <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of households" (prev)="list.prev()" (next)="list.next()" />
        </div>
        <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="households" [empty]="emptyText()" (retry)="list.retry()" />
        <ul class="cards">
          @for (h of list.items(); track h.id) {
            <li>
              <button type="button" class="pick" [attr.aria-current]="selected() === h.id" (click)="select(h.id)">
                <span class="top"><span class="name">{{ h.family_name }} household</span></span>
                <span class="top">
                  <span class="dots" [attr.aria-label]="h.members + (h.members === 1 ? ' person' : ' people')" role="img">
                    @for (d of dotsOf(h); track $index) { <span class="dot" [class.head]="$first">{{ d }}</span> }
                    @if (h.members > maxDots) { <span class="more">+{{ h.members - maxDots }}</span> }
                  </span>
                  <small>Head {{ h.head_name }} · Brgy. {{ h.barangay }}</small>
                </span>
              </button>
            </li>
          }
        </ul>
      </section>
      @if (selected(); as id) {
        <section class="panel" aria-label="Selected household" #panel>
          <app-live-household-page [householdId]="id" [panel]="true" />
        </section>
      }
    </div>
  `,
  styles: [
    LIST_STYLES,
    SPLIT_STYLES,
    `.dots { display: inline-flex; align-items: center; gap: var(--s-1); flex: none; }
     .dot { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: var(--r-pill); background: var(--paper); color: var(--slate); font-size: var(--fs-3xs); font-weight: 600; }
     .dot.head { background: var(--brand); color: var(--white); }
     .more { color: var(--muted); font-size: var(--fs-3xs); }`,
  ],
})
export class LiveHouseholds {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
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
      const r = await this.registry.exportList('households', format, {
        barangay: f === 'ALL' ? undefined : f,
        sector: this.sector() || undefined,
      });
      const name = fileNameOf(r.headers, exportFileName('households', format));
      saveBlob(r.blob, name);
      this.note.set(`Downloaded ${name}.`);
      this.toasts.success('Downloaded ' + name + '.');
    } catch (e) {
      this.note.set(exportError(e));
    } finally {
      this.busy.set('');
    }
  }
  /**
   * Sectors filter (owner, 7 Dec 2026): a sector from the Residents overview's link; the server lists the households with
   * at least one member (head included) in it. The chip clears it.
   */
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute, { optional: true });
  protected readonly sector = signal(sectorFromLink(this.route));
  protected clearSector() {
    this.sector.set('');
    void this.router.navigate([], {
      relativeTo: this.route ?? undefined,
      queryParams: { sector: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected readonly searchText = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly list = new RemoteList<HouseholdRow>(
    (cursor) =>
      this.api.households({
        q: this.query() || undefined,
        barangay: this.access.scopeFilter() === 'ALL' ? undefined : this.access.scopeFilter(),
        sector: this.sector() || undefined,
        cursor,
        limit: LIMIT,
      }),
    LIMIT,
  );

  /** The household in the panel: the first card when a page of the list loads, then the one clicked. */
  protected readonly selected = signal<string | null>(null);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly shown = viewChild(LiveHouseholdPage);
  /** The route's leave question is the panel's: what was typed there about a household or a member. */
  readonly typed = {
    leave: () => this.shown()?.typed.leave() ?? true,
    keep: () => this.shown()?.typed.keep(),
  };
  /** Member dots on a card: the head's initials, then one dot per other member (the rows carry only the count). */
  protected readonly maxDots = 6;

  constructor() {
    keepSearch('households', this.query, (words) => this.find(words));
    effect(() => {
      this.query();
      this.sector();
      this.access.scopeFilter();
      this.access.current();
      untracked(() => void this.list.reload());
    });
    effect(() => {
      const rows = this.list.items();
      untracked(() => {
        // A list read again never takes a half-filled form away: its household stays in the panel.
        if (!this.shown()?.typed.dirty()) this.selected.set(rows[0]?.id ?? null);
      });
    });
  }

  protected select(id: string) {
    if (id !== this.selected() && !this.typed.leave()) return;
    this.selected.set(id);
    const el = this.panel()?.nativeElement;
    if (el && typeof matchMedia === 'function' && matchMedia('(max-width: 1000px)').matches) el.scrollIntoView?.({ block: 'start' });
  }
  protected dotsOf(h: HouseholdRow): string[] {
    const head = h.head_name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .filter((_, i, all) => i === 0 || i === all.length - 1)
      .join('')
      .toUpperCase();
    return [head, ...Array.from({ length: Math.max(0, Math.min(h.members, this.maxDots) - 1) }, () => '')];
  }

  protected type(v: string) {
    this.searchText.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(v.trim()), 300);
  }
  private find(words: string) {
    clearTimeout(this.timer);
    this.searchText.set(words);
    this.query.set(words);
  }
  protected readonly emptyText = computed(
    () =>
      noBarangayYet(this.access.current()) ||
      (this.query() || this.sector() || this.access.scopeFilter() !== 'ALL'
        ? 'No household matches these filters.'
        : 'No households are recorded in your barangays yet.'),
  );
}
