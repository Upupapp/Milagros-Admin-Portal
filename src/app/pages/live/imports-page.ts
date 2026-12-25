import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { dateTime } from '../../core/dates';
import { Import, ImportKind, ImportsApi } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { PageFrame } from '../page-frame';
import { IMPORT_AREAS, IMPORT_KINDS, ImportArea } from './import-kinds';
import { ImportSummary, countsText, importPill } from './import-summary';
import { Icon } from '../../core/ui';
import { ImportWizard } from './import-wizard';
import { CursorPager, LIST_STYLES, ListState } from './live-bits';
import { BackLink } from '../back-link';

/**
 * Historical imports (Kim, 20 Nov 2026), one page per area (`data.area`: residents, tulong, sakuna; API builds):
 * - `…/imports`: the area's past imports, newest first, with New import;
 * - `…/imports/new`: the import wizard (`?kind=` picks the kind on Sakuna);
 * - `…/imports/:id`: one import's summary (rows, failed rows, undo).
 */
@Component({
  selector: 'app-imports-page',
  imports: [BackLink, PageFrame, RouterLink, ListState, CursorPager, ImportWizard, ImportSummary, Icon],
  template: `
    <!-- UI review FE-15 (3 Dec 2026): the back link sits above the banner, as on a request page, and New import is a banner action. -->
    @if (view() !== 'list') { <a class="back" [appBackLink]="area.base" #bk="back"><app-icon name="back" [size]="16" />{{ bk.label('All imports') }}</a> } @else if (backOpens()) { <a class="back" [appBackLink]="area.back.link" #bk2="back"><app-icon name="back" [size]="16" />{{ bk2.label(area.back.label) }}</a> }
    <app-page-frame [tab]="tab" [active]="area.sub" [title]="title()" [desc]="area.desc" [live]="true">
      @if (view() === 'list') { <a inBanner class="btn light" [routerLink]="[area.base, 'new']" [queryParams]="area.kinds.length > 1 ? { kind: kind() } : null">New import</a> }
    </app-page-frame>
    @switch (view()) {
      @case ('new') { <app-import-wizard [kinds]="area.kinds" [start]="kindParam()" [event]="eventParam()" (finished)="done($event)" /> }
      @case ('summary') { <app-import-summary [id]="id()" (again)="again($event)" /> }
      @default {
        @if (area.kinds.length > 1) {
          <div class="toolbar">
            <div class="segbar" role="group" aria-label="What was imported">
              @for (k of area.kinds; track k) { <button type="button" class="filter" [class.on]="kind() === k" [attr.aria-pressed]="kind() === k" (click)="kind.set(k)">{{ kinds[k].title }}@if (tabCounts()[k]; as n) { <span class="n"> ({{ n }})</span> }</button> }
            </div>
          </div>
        }
        <section class="card stack" style="gap: var(--s-2)" aria-labelledby="im-h" [attr.aria-busy]="list.loading()">
          <div class="hrow">
            <h2 id="im-h">Past imports</h2>
            <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [total]="list.total()" [size]="list.size" [busy]="list.loading()" label="Pages of imports" (prev)="list.prev()" (next)="list.next()" />
          </div>
          <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="imports" empty="No imports yet. Start one with New import." (retry)="list.retry()" />
          @if (list.items().length) {
            <div class="scroll-x fit"><table class="as-cards"><caption class="sr-only">Past imports</caption>
              <thead><tr><th>Import</th><th>File</th><th>Started</th><th>Rows</th><th>State</th></tr></thead>
              <tbody>
                @for (i of list.items(); track i.id) {
                  <tr>
                    <td><a class="link" [routerLink]="[area.base, i.id]">{{ i.ref }}</a><br /><span class="muted">{{ i.kind_label }}</span></td>
                    <td class="file" data-label="File">{{ i.filename }}</td>
                    <td data-label="Started"><span>{{ when(i.created_at) }}<br /><span class="muted">by {{ i.created_by }}</span></span></td>
                    <td data-label="Rows">{{ counts(i) }}@if (i.status === 'undone') { · undone }</td>
                    <td data-label="State">@let s = pill(i); <span><span [class]="'pill tone-' + s.tone">{{ s.word }}</span><br /><span class="muted">{{ s.when }}</span></span></td>
                  </tr>
                }
              </tbody>
            </table></div>
          }
        </section>
      }
    }
  `,
  styles: [
    LIST_STYLES,
    `.hrow { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); } .hrow h2 { margin: 0; } .file { overflow-wrap: anywhere; }`,
  ],
})
export class ImportsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ImportsApi);
  private readonly access = inject(AccessService);
  protected readonly area = IMPORT_AREAS[this.route.snapshot.data['area'] as ImportArea['key']];
  protected readonly tab = tabByKey(this.area.tab)!;
  protected readonly kinds = IMPORT_KINDS;
  protected readonly view = signal<'list' | 'new' | 'summary'>(this.route.snapshot.data['view'] ?? 'list');
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private readonly wizard = viewChild(ImportWizard);
  /** Test matrix F6.13 (24 Dec 2026): the route guard asks the wizard before the page is left mid-import. */
  leave(): boolean {
    return this.wizard()?.leave() ?? true;
  }
  protected readonly id = computed(() => this.params().get('id') ?? '');
  protected readonly kindParam = computed(() => this.query().get('kind'));
  /** `?event=`: the disaster an evacuee list is for (after Start a disaster record on the Disasters page). */
  protected readonly eventParam = computed(() => this.query().get('event'));
  protected readonly kind = signal<ImportKind>(this.kindIn(this.route.snapshot.queryParamMap));
  private kindIn(q: ParamMap): ImportKind {
    return this.area.kinds.find((k) => k === q.get('kind')) ?? this.area.kinds[0];
  }
  protected readonly title = computed(() =>
    this.view() === 'new' ? 'New import' : this.view() === 'summary' ? 'Import summary' : this.area.title,
  );
  protected readonly backOpens = computed(() => this.area.back.opens(this.access.current()));
  protected readonly when = dateTime;
  protected readonly counts = countsText;
  protected readonly pill = importPill;

  protected readonly list = new RemoteList<Import>(async (cursor) => {
    const r = await this.api.list({ kind: this.kind(), cursor, limit: 20 });
    return { items: r.items, next_cursor: r.next_cursor };
  });

  /**
   * QA (1 Dec 2026): how many imports each kind has, on its button, so the other kinds' imports are not hidden behind
   * the one that opens first ("50+" past one page). Empty while unknown.
   */
  protected readonly tabCounts = signal<Partial<Record<ImportKind, string>>>({});

  constructor() {
    effect(() => {
      this.kind();
      if (this.view() === 'list') untracked(() => void this.list.reload());
    });
    if (this.view() === 'list' && this.area.kinds.length > 1) {
      void this.countTabs();
      // Edge matrix O7 (25 Dec 2026): the kind chosen stays on reload and on Back from an import.
      keepInAddress(
        () => ({ kind: this.kind() === this.area.kinds[0] ? null : this.kind() }),
        (q) => this.kind.set(this.kindIn(q)),
      );
    }
  }

  private async countTabs() {
    const out: Partial<Record<ImportKind, string>> = {};
    await Promise.all(
      this.area.kinds.map(async (k) => {
        try {
          const r = await this.api.list({ kind: k, limit: 50 });
          out[k] = r.items.length + (r.next_cursor ? '+' : '');
        } catch {
          /* the button shows no count */
        }
      }),
    );
    this.tabCounts.set(out);
  }

  /** QA (1 Dec 2026): a finished import's summary at its own address, so Back does not start the wizard again. */
  protected done(i: Import) {
    void this.router.navigate([this.area.base, i.id], { replaceUrl: true });
  }

  protected again(kind: string) {
    void this.router.navigate([this.area.base, 'new'], { queryParams: this.area.kinds.length > 1 ? { kind } : {} });
  }
}
