import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { BARANGAYS, barangaysText } from '../core/barangays';
import { download, toCsv } from '../core/csv';
import { displayLabel, serviceName } from '../core/display-text';
import { printSheet } from '../core/print';
import { TAB_ITEMS, tabByKey } from '../core/nav';
import { Card, Col } from '../core/page-config';
import { PageData } from '../core/page-data';
import { PageStore } from '../core/page-store';
import { fmtDate } from '../core/dates';
import { idTypeByShort } from '../core/id-types';
import { RECORD_SPECS } from '../core/records';
import { ResidentStore } from '../core/resident-store';
import { pageFor } from '../core/pages';
import { ServiceStore } from '../core/service-store';
import { Icon, initials } from '../core/ui';
import { phaseTone, toneOf } from '../core/status';
import { REFERENCE_SHAPE } from '../core/reference';
import { WorkflowStore } from '../core/workflow';
import { CardGrid } from './card-grid';
import { Editor, Field, ListEditor } from './list-editor';
import { PageFrame } from './page-frame';
import { Pager, pageOf } from './pager';
import { QueuePanel } from './queue-panel';
import { SampleNotice } from './sample-notice';
import { AnnounceNotice } from './announce-notice';
import { Toasts } from '../core/toast';
import { exportFileName, oneBarangay } from '../core/file-names';

type Row = (string | number)[];

/** Columns that hold a Dokyu or Tulong item ("Live Birth copy" or "Live Birth copy · DOK-2026-1171"). */
const SERVICE_COLS = new Set(['item', 'service', 'doc', 'program']);

const PHOTOS = [
  'img/hero.jpg',
  'img/banner1.jpg',
  'img/banner2.jpg',
  'img/banner3.jpg',
  'img/pagdangan.jpg',
  'img/parish.jpg',
  'img/coast.jpg',
  'img/park.jpg',
];
/** A report on the Reports page, and the page whose rows it downloads. */
const REPORT_SOURCE: Record<string, [string, string]> = {
  'Residents by barangay': ['residents', 'resident-registry'],
  'Dokyu requests': ['dokyu', 'request-queue'],
  'Tulong applications': ['tulong', 'applications'],
  'Incident reports': ['sakuna', 'incident-reports'],
  Payments: ['payments', 'transactions'],
  'Admin activity': ['access', 'audit-log'],
};

/** Renders any sub function from its content: search, filter, add, edit, export, and the queue detail. */
@Component({
  selector: 'app-config-page',
  imports: [PageFrame, Icon, RouterLink, Pager, QueuePanel, ListEditor, CardGrid, SampleNotice, AnnounceNotice],
  template: `
    @if (tab(); as t) {
      @if (page(); as p) {
        <app-page-frame [tab]="t" [active]="slug()" [title]="label(p.sub)" [desc]="p.desc" [stats]="p.stats" />
        <app-sample-notice [detail]="sampleDetail()" />
        @if (t.key === 'settings' && slug() === 'barangays') { <app-announce-notice /> }

        <div class="toolbar rise">
          @if(t.key==='sakuna'&&slug()==='advisories-and-alerts'){<a class="btn" routerLink="/sakuna/advisories-and-alerts/operations">Targeted advisories</a>}
          @if(t.key==='sakuna'&&slug()==='evacuation-centres'){<a class="btn" routerLink="/sakuna/evacuation-centres/operations">Center operations</a>}
          @if (p.cols) {
            <label class="search">
              <span class="sr-only">Search this page</span>
              <app-icon name="search" [size]="16" />
              <input type="search" [value]="query()" (input)="query.set($any($event.target).value); pageNo.set(0)" placeholder="Search this page" />
            </label>
            @if (statuses().length > 1) {
              <!-- Picker B (owner, 11 Dec 2026): one segmented bar; past six options, five show and the rest are under More. -->
              <div class="segbar" role="group" aria-label="Filter by status">
                @for (s of statusShown(); track s) {
                  <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s); pageNo.set(0)">{{ s }}</button>
                }
                @if (statusRest().length) {
                  <details class="segmore" #more [class.on]="statusRest().includes(status())">
                    <summary>{{ statusRest().includes(status()) ? status() : 'More' }}</summary>
                    <div class="segmenu">
                      @for (s of statusRest(); track s) {
                        <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s); pageNo.set(0); more.open = false">{{ s }}</button>
                      }
                    </div>
                  </details>
                }
              </div>
            }
          }
          <span style="flex: 1"></span>
          @if (p.cols && canExport()) { <button type="button" class="btn small" (click)="exportCsv()"><app-icon name="doc" [size]="16" />Export CSV</button> }
          @if (p.cols && p.tab === 'sakuna') { <button type="button" class="btn small" (click)="print()"><app-icon name="doc" [size]="16" />Print</button> }
          @if (canWrite() && addLabel()) { <button type="button" class="btn small primary" (click)="startAdd()">{{ addLabel() }}</button> }
        </div>

        @if (narrowed()) { <p class="notice rise">{{ narrowed() }}</p> }
        @if (notHere()) { <p class="notice rise" role="status">{{ notHere() }} is not in this list: it may be finished, filtered out, or outside your barangays and items. The first record is shown instead.</p> }
        @if (saved()) { <p class="notice ok" role="status">{{ saved() }}</p> }

        <app-list-editor [(editor)]="editor" (save)="save()" (remove)="remove()" />

        @if (p.cols) {
          <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
            <section class="card stack rise d2" style="flex: 999 1 520px; min-width: 0; gap: var(--s-2)" aria-labelledby="t-h">
              <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
                <h2 id="t-h" [class.sr-only]="p.title === p.sub">{{ p.title }}</h2>
                <!-- The pager sits on this row, at its right end (owner, 11 Dec 2026); with more than one page it gives the count. -->
                <span class="wrap" style="align-items: center; gap: var(--s-2); margin-left: auto">
                  <span class="muted">@if (rows().length <= 10) { {{ rows().length }} shown · }{{ p.hint }}</span>
                  <app-pager [total]="rows().length" [(page)]="pageNo" />
                </span>
              </div>
              <div class="scroll-x">
                <table style="min-width: 640px" [class.one-line]="p.oneLine"><caption class="sr-only">{{ p.title }}</caption>
                  <thead>
                    <tr>
                      @for (c of p.cols; track c.key) { <th>{{ c.head }}</th> }
                      @if (linked() || isReports() || (p.rowAction && canWrite() && editable())) { <th><span class="sr-only">Actions</span></th> }
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of pageRows(); track row.idx) {
                      <tr [class.sel]="p.queue && idOf(row.cells) === selectedId()" [class.pick]="!!p.queue" (click)="p.queue && pick(idOf(row.cells))">
                        @for (c of p.cols; track c.key; let i = $index) {
                          <td [class.ref]="isRef(row.cells[i])" [class.clip]="p.oneLine && c.clip" [attr.title]="p.oneLine && c.clip ? shown(c.key, row.cells[i]) : null">
                            @switch (c.type) {
                              @case ('name') {
                                <span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar tone-blue">{{ initialsOf(row.cells[i]) }}</span>
                                  @if (i === 0) { <button type="button" class="link" (click)="openRow(row); $event.stopPropagation()">{{ shown(c.key, row.cells[i]) }}</button> } @else { <span style="font-weight: 500">{{ shown(c.key, row.cells[i]) }}</span> }
                                </span>
                              }
                              @case ('bold') {
                                @if (i === 0) { <button type="button" class="link" (click)="openRow(row); $event.stopPropagation()">{{ shown(c.key, row.cells[i]) }}</button> } @else { <span style="font-weight: 500">{{ shown(c.key, row.cells[i]) }}</span> }
                              }
                              @case ('muted') { <span style="color: var(--muted)">{{ shown(c.key, row.cells[i]) }}</span> }
                              @case ('pill') { <span class="pill" [class]="'pill tone-' + tone(row.cells[i])">{{ shown(c.key, row.cells[i]) }}</span> }
                              @case ('bar') {
                                <span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="track" style="width: 90px"><span class="grow" [style.width.%]="row.cells[row.cells.length - 1]" style="background: var(--brand-300)"></span></span><span style="color: var(--slate)">{{ shown(c.key, row.cells[i]) }}</span></span>
                              }
                              @default { <span style="color: var(--slate)">{{ shown(c.key, row.cells[i]) }}</span> }
                            }
                          </td>
                        }
                        @if (linked()) {
                          <td style="text-align: right; white-space: nowrap">@if (linkOf(row); as to) { <a class="btn small" [routerLink]="to.path" [queryParams]="to.query" (click)="$event.stopPropagation()">{{ p.rowAction || 'Open' }}</a> }
                            @if (addLabel() && canEditRow(row)) { <button type="button" class="btn small" (click)="startEdit(row.idx); $event.stopPropagation()">Edit</button> }</td>
                        } @else if (isReports()) {
                          <td style="text-align: right">@if (canExport()) { <button type="button" class="btn small" (click)="rowClick(row); $event.stopPropagation()">{{ p.rowAction }}</button> }</td>
                        } @else if (p.rowAction && canWrite() && editable()) {
                          <td style="text-align: right">@if (canEditRow(row)) { <button type="button" class="btn small" (click)="rowClick(row); $event.stopPropagation()">{{ p.rowAction }}</button> }</td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (!rows().length) { <p class="empty">Nothing matches here. Clear the search or filter, or check your barangays and items.</p> }
              @if (p.note) { <p class="muted" style="line-height: 1.5; margin-top: var(--s-1)">{{ p.note }}</p> }
            </section>
            @if (offRows().length) {
              <section class="card stack rise d3" style="flex: 1 1 100%; min-width: 0; gap: var(--s-2)" aria-labelledby="off-h">
                <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)"><h2 id="off-h">Switched off</h2><span class="muted">{{ offRows().length }}</span></div>
                <p class="muted">Not in the app and closed to new requests. Each keeps its history, and requests already filed stay in the queue.</p>
                <div class="scroll-x" tabindex="0" role="region" aria-label="Switched-off services table; scroll sideways for every column">
                  <table style="min-width: 480px"><caption class="sr-only">Switched off</caption>
                    <thead><tr><th>Service</th><th>Section</th><th>Status</th></tr></thead>
                    <tbody>@for (row of offRows(); track row.idx) { <tr><td><button type="button" class="link" (click)="openRow(row)">{{ row.cells[0] }}</button></td><td><span style="color: var(--slate)">{{ row.cells[1] }}</span></td><td><span class="pill tone-slate">Switched off</span></td></tr> }</tbody>
                  </table>
                </div>
              </section>
            }

            @if (selectedCells(); as cells) { <app-queue-panel [tab]="t" [page]="p" [slug]="slug()" [cells]="cells" /> }

            @if (record(); as v) {
              <section class="card stack rise" style="flex: 1 1 300px; gap: var(--s-2)" aria-labelledby="v-h" aria-live="polite">
                <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2); flex-wrap: nowrap">
                  <h2 id="v-h" style="font-size: var(--fs-lg)">{{ v.title }}</h2>
                  <button type="button" class="btn small" (click)="viewing.set(null)">Close</button>
                </div>
                <dl class="facts">
                  @for (f of v.facts; track f[0]) { <div><dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd></div> }
                </dl>
                @if (p.rowAction && canWrite() && editable()) { <button type="button" class="btn small primary" style="align-self: flex-start" (click)="startEdit(v.idx)">{{ p.rowAction }}</button> }
              </section>
            }

            @if (p.side; as side) {
              <section class="card stack rise d3" style="flex: 1 1 280px; gap: var(--s-2)" aria-labelledby="s-h">
                <h2 id="s-h">{{ side.title }}</h2>
                @for (x of side.items; track x[0]) {
                  <div class="stack" style="gap: var(--s-1)">
                    <div class="wrap" style="justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap"><span style="color: var(--text)">{{ x[0] }}</span><span style="font-weight: 500; text-align: right">{{ x[1] }}</span></div>
                    @if (x.length > 2) { <div class="track"><span class="grow" [style.width.%]="x[2]"></span></div> }
                  </div>
                }
                @if (side.note) { <span class="muted" style="line-height: 1.5">{{ side.note }}</span> }
              </section>
            }
          </div>
        }

        @if (p.cards) {
          <app-card-grid [cards]="cards()" [label]="p.sub" [editLabel]="p.rowAction || 'Edit'" [canWrite]="canWrite()" [previewBase]="previews() ? ['/', t.key, slug()] : null" (edit)="startEditCard($event)" (move)="moveCard($event.i, $event.by)" />
          @if (p.note) { <p class="muted">{{ p.note }}</p> }
        }
      } @else {
        <p class="empty">This page has no content yet.</p>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .search { position: relative; display: flex; align-items: center; flex: 0 1 280px; color: var(--muted); } .search app-icon { position: absolute; left: 12px; }
    .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .notice { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-sm); } .notice.ok { background: var(--green-50); color: var(--green); }
    .empty { padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--muted); font-size: var(--fs-sm); }
    .facts { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); } .facts div { display: flex; flex-direction: column; gap: var(--s-0); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); white-space: pre-line; overflow-wrap: anywhere; }
    tr.pick { cursor: pointer; } tr.sel, tr.sel:hover { background: var(--brand-50); }
    .link { min-height: var(--ctl); padding: 0; border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; text-align: left; }
  `,
})
export class ConfigPage {
  private readonly route = inject(ActivatedRoute);
  private readonly toasts = inject(Toasts);
  private readonly access = inject(AccessService);
  private readonly pages = inject(PageStore);
  private readonly data = inject(PageData);
  private readonly router = inject(Router);
  private readonly services = inject(ServiceStore);
  private readonly residents = inject(ResidentStore);
  private readonly opened = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('open'))), { initialValue: null });
  private readonly asked = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('q') ?? '')), { initialValue: '' });
  private readonly askedStatus = toSignal(this.route.queryParamMap.pipe(map((q) => q.get('status') ?? '')), { initialValue: '' });
  /** The row being read in the side panel, on pages that are not queues. */
  protected readonly viewing = signal<number | null>(null);
  protected readonly store = inject(WorkflowStore);
  private readonly params = toSignal(this.route.paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', sub: p.get('sub') ?? '' }))), {
    initialValue: { tab: '', sub: '' },
  });

  protected readonly tab = computed(() => tabByKey(this.params().tab));
  protected readonly slug = computed(() => this.params().sub);
  protected readonly page = computed(() => pageFor(this.params().tab, this.params().sub));
  private readonly key = computed(() => this.params().tab + '/' + this.params().sub);

  protected readonly query = signal('');
  protected readonly status = signal('All');
  protected readonly editor = signal<Editor | null>(null);
  protected readonly saved = signal('');
  private readonly picked = signal<string | null>(null);

  constructor() {
    // A different page starts clean.
    effect(() => {
      this.key();
      this.query.set(this.asked());
      this.pageNo.set(0);
      this.status.set(this.askedStatus() || 'All');
      this.viewing.set(null);
      this.editor.set(null);
      this.saved.set('');
      this.picked.set(null);
    });
    // A link that names a record (from search or elsewhere) wins over the row clicked before.
    effect(() => {
      this.opened();
      this.picked.set(null);
    });
  }

  /** A non-View action on this sub function, or, where access is per item, on any item of the tab. */
  protected readonly canWrite = computed(() => {
    const p = this.access.current();
    if (p.superAdmin) return true;
    const items = p.tabs[this.params().tab]?.items ?? {};
    if (TAB_ITEMS[this.params().tab]) return Object.values(items).some((a) => a.some((x) => x !== 'View'));
    return (items[this.page()?.sub ?? ''] ?? []).some((x) => x !== 'View');
  });

  /** A row that names a service, program or ID type can be changed only by someone with an action on that one. */
  protected canEditRow(row: { cells: Row }) {
    const p = this.access.current();
    if (p.superAdmin) return true;
    const tab = this.params().tab;
    const item = String(row.cells[0]);
    if (TAB_ITEMS[tab]?.some((g) => g.items.includes(item))) return (p.tabs[tab]?.items[item] ?? []).some((x) => x !== 'View');
    return this.canWrite();
  }

  /** Balita posts and events open on a preview of how residents see them. */
  protected readonly previews = computed(() => this.key() === 'balita/balita-posts' || this.key() === 'balita/events');
  protected readonly isReports = computed(() => this.key() === 'dashboard/reports-and-exports');
  /** The API-build notice: what on this page is not the server's. */
  protected readonly sampleDetail = computed(() =>
    this.key() === 'access/scopes'
      ? 'The staff counts are live; the figures and the rest of this page are samples.'
      : this.isReports()
        ? 'Reports download sample rows, not live records.'
        : 'This page does not show live records yet.',
  );
  /** Where a tab has an Export action, taking rows out needs it. */
  protected readonly canExport = computed(() => {
    const tab = this.tab();
    const me = this.access.current();
    if (!tab || !tab.actions.includes('Export') || me.superAdmin) return true;
    return (me.tabs[tab.key]?.items[this.page()?.sub ?? ''] ?? []).includes('Export');
  });

  /** The banner action becomes "add" unless it is an export or a one-off. */
  protected readonly addLabel = computed(() => {
    if (this.key() === 'tulong/programs') return 'Add a program';
    // DOKYU-TWO-SERVICES (Kim, answer 4): only the Super Admin adds a Dokyu service.
    if (this.key() === 'dokyu/services-catalogue' && !this.access.current().superAdmin) return '';
    // An advisory is written under Advisories & alerts; this button goes there.
    if (this.key() === 'sakuna/incident-reports')
      return canOpenSub(this.access.current(), 'sakuna', 'advisories-and-alerts') ? 'Send advisory' : '';
    const a = this.page()?.action ?? '';
    return /^(Export|Download|Run|Publish)/.test(a) || !a || !this.editable() ? '' : a;
  });

  private col(key: string) {
    return this.page()?.cols?.findIndex((c) => c.key === key) ?? -1;
  }

  /** Rows the person may see (their barangays and items), with this session's edits and status changes. */
  private readonly scoped = computed(() => this.data.rows(this.params().tab, this.params().sub));
  /** Computed pages (Scopes, Audit log) cannot be added to or edited. */
  protected readonly editable = computed(() => !this.data.isDerived(this.key()));

  protected readonly statuses = computed(() => {
    const i = this.col('status');
    return i < 0 ? [] : Array.from(new Set(this.scoped().map((r) => String(r.cells[i]))));
  });
  /** The status bar's options: "All" and each status; past six, the first five show and the rest fold under "More". */
  private readonly statusOpts = computed(() => ['All', ...this.statuses()]);
  protected readonly statusShown = computed(() => (this.statusOpts().length > 6 ? this.statusOpts().slice(0, 5) : this.statusOpts()));
  protected readonly statusRest = computed(() => (this.statusOpts().length > 6 ? this.statusOpts().slice(5) : []));

  protected readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const want = this.status();
    const i = this.col('status');
    const width = this.page()?.cols?.length ?? 0;
    return this.scoped().filter(({ cells }) => {
      if (this.key() === 'dokyu/services-catalogue' && i >= 0 && String(cells[i]) === 'Switched off') return false;
      if (want !== 'All' && i >= 0 && String(cells[i]) !== want) return false;
      return !q || cells.slice(0, width).some((c, k) => this.hit(this.page()?.cols?.[k]?.key ?? '', c, q));
    });
  });

  /** DOKYU-TWO-SERVICES: switched-off Dokyu services, listed apart from the two in the app (search applies). */
  protected readonly offRows = computed(() => {
    if (this.key() !== 'dokyu/services-catalogue') return [];
    const q = this.query().trim().toLowerCase(),
      i = this.col('status');
    return this.scoped().filter(
      ({ cells }) =>
        String(cells[i]) === 'Switched off' && (!q || cells.slice(0, 2).some((c, k) => this.hit(this.page()?.cols?.[k]?.key ?? '', c, q))),
    );
  });
  /** One scroll per page: tables show ten rows at a time. */
  protected readonly pageNo = signal(0);
  private readonly paged = computed(() => pageOf(this.rows(), this.pageNo()));
  protected readonly pageRows = computed(() => this.paged().rows);

  protected readonly cards = computed(() => this.pages.cards(this.key(), this.page()?.cards ?? []));

  protected readonly narrowed = computed(() => {
    const tab = this.tab();
    const p = this.page();
    if (!tab || !p?.cols) return '';
    const allowed = this.access.barangaysFor(tab);
    if (allowed && this.col('barangay') >= 0)
      return allowed.length ? 'Showing only ' + barangaysText(allowed) + '.' : 'This barangay is outside your scope.';
    return '';
  });

  /** FE-27: a Sakuna list as shown (search and status filter applied) on A4. These pages hold sample rows, and the sheet says so. */
  protected print() {
    const p = this.page();
    if (!p?.cols) return;
    const n = this.rows().length;
    printSheet({
      title: displayLabel(p.sub),
      by: this.access.current().role,
      sample: true,
      empty: 'No row in this list.',
      lines: [(this.status() !== 'All' ? 'Status: ' + this.status() + ' · ' : '') + n + (n === 1 ? ' row' : ' rows')],
      heads: p.cols.map((c) => c.head),
      rows: this.rows().map((r) => r.cells.slice(0, p.cols!.length).map((v, i) => this.shown(p.cols![i].key, v))),
    });
  }

  protected exportCsv() {
    const p = this.page();
    if (!p?.cols) return;
    const name = exportFileName(this.key().replace('/', '-'), 'csv', {
      barangay: this.col('barangay') >= 0 ? oneBarangay(this.access.barangaysFor(this.tab())) : null,
    });
    download(
      name,
      toCsv(
        p.cols.map((c) => c.head),
        this.rows().map((r) => r.cells.slice(0, p.cols!.length).map((v, i) => this.shown(p.cols![i].key, v))),
      ),
    );
    this.saved.set('Exported ' + this.rows().length + ' rows. The file holds only what you can see here.');
    this.toasts.success('Downloaded ' + name + '.');
  }

  // ----- adding and editing

  private optionsFor(c: Col): string[] | null {
    const tab = this.tab()!;
    // The 27 barangays are fixed by law and the census: under Settings their name cannot be changed.
    if (c.key === 'barangay' && this.key() === 'settings/barangays') return null;
    if (c.key === 'barangay') return this.access.barangaysFor(tab) ?? BARANGAYS.map((b) => b.name);
    if (c.key === 'item' && TAB_ITEMS[tab.key])
      return TAB_ITEMS[tab.key].flatMap((g) => g.items).filter((i) => can(this.access.current(), tab.key, i, 'View'));
    if (c.type === 'pill') return Array.from(new Set((this.page()?.rows ?? []).map((r) => String(r[this.col(c.key)]))));
    return null;
  }

  protected startAdd() {
    // New services and programs are built in the stepper, from their form document.
    if (this.key() === 'dokyu/services-catalogue') return void this.router.navigate(['/dokyu/add-service']);
    if (this.key() === 'tulong/programs') return void this.router.navigate(['/tulong/add-program']);
    if (this.key() === 'digital-id/resident-ids') return void this.router.navigate(['/digital-id/issue']);
    if (this.key() === 'sakuna/incident-reports') return void this.router.navigate(['/sakuna/advisories-and-alerts']);
    const p = this.page()!;
    if (p.cols) {
      const spec = RECORD_SPECS[this.key()];
      // A new record starts at its first stage; its status is moved on its own page, with that page's checks.
      const first = spec?.stages?.[0] ?? (spec ? 'Standby' : '');
      this.editor.set({
        kind: 'row',
        idx: -1,
        title: this.addLabel(),
        fields: [
          ...p.cols.map((c) => {
            const options = c.key === 'status' && spec ? [first] : this.optionsFor(c);
            return { key: c.key, label: c.head, value: options?.[0] ?? '', options };
          }),
          ...this.extraFields({}),
        ],
      });
    } else {
      this.editor.set({
        kind: 'card',
        idx: -1,
        title: this.addLabel(),
        fields: this.cardFields({ title: '', status: this.cards()[0]?.status }),
      });
    }
    this.saved.set('');
  }

  protected startEdit(idx: number) {
    const p = this.page()!;
    const cells = this.pages.rows(this.key(), p.rows ?? [])[idx];
    if (!cells || !p.cols) return;
    this.editor.set({
      kind: 'row',
      idx,
      title: (p.rowAction ?? 'Edit') + ': ' + cells[0],
      fields: [
        ...p.cols.map((c, i) => ({
          key: c.key,
          label: c.head,
          value: String(cells[i]),
          options: c.key === 'status' && RECORD_SPECS[this.key()] ? [String(cells[i])] : this.optionsFor(c),
        })),
        ...this.extraFields(this.pages.extras(this.key(), String(cells[0]))),
      ],
    });
    this.saved.set('');
  }

  private extraFields(values: Record<string, string>): Field[] {
    return (this.page()?.form ?? []).map((f) => ({
      key: f.key,
      label: f.label,
      value: values[f.key] ?? '',
      options: null,
      type: f.type,
      extra: true,
    }));
  }

  /** A row's button: download a report, or open the edit form. */
  protected rowClick(row: { cells: Row; idx: number }) {
    const source = this.isReports() ? REPORT_SOURCE[String(row.cells[0])] : undefined;
    if (this.isReports()) {
      if (!this.canExport()) return;
      if (!source) return void this.saved.set('"' + row.cells[0] + '" has no data behind it yet in this demo.');
      if (!canOpenSub(this.access.current(), source[0], source[1]))
        return void this.saved.set('"' + row.cells[0] + '" comes from a page that is not in your access, so there is nothing to download.');
    }
    // A service or program made in the portal is changed in the builder, not in a one-line form.
    const made = this.services.byName(this.params().tab, String(row.cells[0]));
    if (made && /catalogue|programs/.test(this.params().sub)) return void this.router.navigate(['/services', made.key]);
    if (!source) return this.startEdit(row.idx);
    const p = pageFor(source[0], source[1])!;
    const rows = this.data
      .rows(source[0], source[1])
      .map((r) => r.cells.slice(0, p.cols!.length).map((v, i) => this.shown(p.cols![i].key, v)));
    download(
      exportFileName(source.join('-'), 'csv', {
        barangay: p.cols!.some((c) => c.key === 'barangay') ? oneBarangay(this.access.barangaysFor(tabByKey(source[0]))) : null,
      }),
      toCsv(
        p.cols!.map((c) => c.head),
        rows,
      ),
    );
    this.saved.set('Downloaded "' + row.cells[0] + '": ' + rows.length + ' rows, limited to what you can open.');
    this.toasts.success('Downloaded ' + source.join('-') + '.csv.');
  }

  private cardFields(c: Card): Field[] {
    const statuses = Array.from(new Set((this.page()?.cards ?? []).map((x) => x.status).filter((x): x is string => !!x)));
    const fields: Field[] = [{ key: 'title', label: 'Title', value: c.title, options: null }];
    if (c.lines)
      c.lines.forEach((line, i) =>
        fields.push({ key: 'line' + i, label: i === 0 ? 'Name' : 'Role or detail', value: line, options: null }),
      );
    else fields.push({ key: 'sub', label: 'Caption', value: c.sub ?? '', options: null });
    if ((this.page()?.cards ?? []).some((x) => x.tag)) fields.push({ key: 'tag', label: 'Category', value: c.tag ?? '', options: null });
    if (statuses.length)
      fields.push({ key: 'status', label: 'Status', value: c.status ?? statuses[0], options: Array.from(new Set([...statuses, 'Draft'])) });
    if ((this.page()?.cards ?? []).some((x) => x.img))
      fields.push({
        key: 'img',
        label: 'Photo',
        value: c.img ?? PHOTOS[0],
        options: c.img && !PHOTOS.includes(c.img) ? [c.img, ...PHOTOS] : PHOTOS,
      });
    return [...fields, ...this.extraFields(c.extra ?? {})];
  }

  protected startEditCard(idx: number) {
    const c = this.cards()[idx];
    this.editor.set({ kind: 'card', idx, title: (this.page()?.rowAction ?? 'Edit') + ': ' + c.title, fields: this.cardFields(c) });
    this.saved.set('');
  }

  protected save() {
    const e = this.editor();
    const p = this.page();
    if (!e || !p || !this.canWrite() || !e.fields[0].value.trim()) return;
    if (e.kind === 'row' && e.idx >= 0 && !this.canEditRow({ cells: this.pages.rows(this.key(), p.rows ?? [])[e.idx] ?? [] })) return;
    // Two records on one list cannot share the name that identifies them.
    const idCol = RECORD_SPECS[this.key()] ? this.col(RECORD_SPECS[this.key()].id) : -1;
    if (
      e.kind === 'row' &&
      idCol >= 0 &&
      this.pages
        .rows(this.key(), p.rows ?? [])
        .some((r, i) => i !== e.idx && String(r[idCol]).trim().toLowerCase() === e.fields[idCol].value.trim().toLowerCase())
    )
      return void this.saved.set(
        'There is already a ' +
          RECORD_SPECS[this.key()].noun.toLowerCase() +
          ' called "' +
          e.fields[idCol].value.trim() +
          '". Give this one a different name.',
      );
    const who = this.access.actor();
    const name = e.fields[0].value.trim();
    if (e.kind === 'row' && p.cols) {
      const all = [...this.pages.rows(this.key(), p.rows ?? [])];
      const cells: Row = e.fields.filter((f) => !f.extra).map((f) => f.value.trim());
      this.pages.setExtras(this.key(), name, Object.fromEntries(e.fields.filter((f) => f.extra).map((f) => [f.key, f.value.trim()])));
      if (p.hasPct) cells.push(e.idx >= 0 ? all[e.idx][all[e.idx].length - 1] : 0);
      if (e.idx >= 0) all[e.idx] = cells;
      else all.unshift(cells);
      // A bar follows the number beside it: each is drawn against the largest in the list.
      const bar = p.cols.findIndex((c) => c.type === 'bar');
      const num = (v: string | number) => Number(String(v).replace(/[^0-9.]/g, '')) || 0;
      if (p.hasPct && bar >= 0) {
        const max = Math.max(1, ...all.map((r) => num(r[bar])));
        for (const r of all)
          r[r.length - 1] = String(r[bar]).includes('%') ? Math.min(100, num(r[bar])) : Math.round((num(r[bar]) / max) * 100);
      }
      this.pages.setRows(this.key(), all);
    } else {
      const all = [...this.cards()];
      const get = (k: string) => e.fields.find((f) => f.key === k)?.value.trim();
      const base: Card = e.idx >= 0 ? { ...all[e.idx] } : { title: '' };
      const lines = e.fields.filter((f) => f.key.startsWith('line')).map((f) => f.value.trim());
      const extra = Object.fromEntries(e.fields.filter((f) => f.extra).map((f) => [f.key, f.value.trim()]));
      const card: Card = {
        ...base,
        extra: { ...base.extra, ...extra },
        title: name,
        sub: get('sub') ?? base.sub,
        tag: get('tag') ?? base.tag,
        status: get('status') ?? base.status,
        img: get('img') ?? base.img,
        lines: lines.length ? lines : base.lines,
      };
      if (get('img') && get('img') !== base.img) card.alt = 'LGU photo for ' + name;
      if (e.idx >= 0) all[e.idx] = card;
      else all.unshift(card);
      this.pages.setCards(this.key(), all);
    }
    this.store.note(who, (e.idx >= 0 ? 'changed ' : 'added ') + name + ' in ' + p.sub + '.');
    this.saved.set((e.idx >= 0 ? 'Saved ' : 'Added ') + name + '.');
    this.toasts.success(this.saved());
    this.editor.set(null);
  }

  protected remove() {
    const e = this.editor();
    const p = this.page();
    if (!e || !p || e.idx < 0 || !this.canWrite()) return;
    if (e.kind === 'row' && !this.canEditRow({ cells: this.pages.rows(this.key(), p.rows ?? [])[e.idx] ?? [] })) return;
    const name = e.fields[0].value;
    if (e.kind === 'row')
      this.pages.setRows(
        this.key(),
        this.pages.rows(this.key(), p.rows ?? []).filter((_, i) => i !== e.idx),
      );
    else
      this.pages.setCards(
        this.key(),
        this.cards().filter((_, i) => i !== e.idx),
      );
    this.store.note(this.access.actor(), 'removed ' + name + ' from ' + p.sub + '.');
    this.saved.set('Removed ' + name + '.');
    this.toasts.success(this.saved());
    this.editor.set(null);
  }

  protected moveCard(i: number, by: number) {
    const all = [...this.cards()];
    const j = i + by;
    if (j < 0 || j >= all.length || !this.canWrite()) return;
    [all[i], all[j]] = [all[j], all[i]];
    this.pages.setCards(this.key(), all);
    this.saved.set('Moved ' + all[j].title + '. Residents see this order.');
    this.toasts.success(this.saved());
  }

  // ----- the queue detail

  protected idOf(cells: Row) {
    const p = this.page();
    return p?.queue ? String(cells[this.col(p.queue.id)]) : '';
  }

  protected readonly selectedId = computed(() => {
    const ids = this.rows().map((r) => this.idOf(r.cells));
    const want = this.picked() ?? this.opened();
    return want && ids.includes(want) ? want : (ids[0] ?? '');
  });
  /** Said when a link asked for a record that is not in this list for this person. */
  protected readonly notHere = computed(() => {
    const o = this.opened();
    return o && !this.picked() && this.page()?.queue && !this.rows().some((r) => this.idOf(r.cells) === o) ? o : '';
  });

  protected pick(id: string) {
    this.picked.set(id);
  }

  /** Pages whose rows open a page of their own. */
  private static readonly LINKED = [
    'residents/resident-registry',
    'residents/verification-queue',
    'residents/rejected-and-appeals',
    'residents/households',
    'digital-id/resident-ids',
    'digital-id/government-id-wallet',
    'digital-id/qr-scan-log',
  ];
  protected readonly linked = computed(() => ConfigPage.LINKED.includes(this.key()) || (!!RECORD_SPECS[this.key()] && !this.page()?.queue));
  /** Where a row of a Residents or Digital ID list leads. */
  protected linkOf(row: { cells: Row; idx: number }): { path: (string | number)[]; query?: Record<string, string> } | null {
    const key = this.key();
    const first = String(row.cells[0]);
    const spec = RECORD_SPECS[key];
    if (spec) return { path: ['/', this.params().tab, this.params().sub, String(row.cells[this.col(spec.id)])] };
    if (key === 'digital-id/government-id-wallet') {
      const t = idTypeByShort(first);
      return t ? { path: ['/digital-id/wallet', t.key] } : null;
    }
    if (key === 'digital-id/qr-scan-log') return { path: ['/digital-id/scan', row.idx] };
    const r = this.residents.byName(first);
    if (!r) return null;
    if (key === 'digital-id/resident-ids') return { path: ['/digital-id/card', r.id] };
    if (key === 'residents/households') return { path: ['/residents/household', r.household.id] };
    return { path: ['/residents/resident', r.id], query: key === 'residents/resident-registry' ? undefined : { view: 'verification' } };
  }

  /** A queue row selects the record; any other row opens it to read. */
  protected openRow(row: { cells: Row; idx: number }) {
    const to = this.linked() && !this.page()?.queue ? this.linkOf(row) : null;
    if (to) return void this.router.navigate(to.path, { queryParams: to.query });
    const made = this.services.byName(this.params().tab, String(row.cells[0]));
    if (made && /catalogue|programs/.test(this.params().sub)) return void this.router.navigate(['/services', made.key]);
    if (this.page()?.queue) this.pick(this.idOf(row.cells));
    else this.viewing.set(row.idx);
  }

  /** Every field of the row being read, with its extra form values. */
  protected readonly record = computed(() => {
    const p = this.page();
    const idx = this.viewing();
    if (idx === null || !p?.cols || p.queue) return null;
    const row = this.scoped().find((r) => r.idx === idx);
    if (!row) return null;
    const extras = this.pages.extras(this.key(), String(row.cells[0]));
    const facts: [string, string][] = p.cols.map((c, i): [string, string] => [c.head, String(row.cells[i])]);
    for (const f of p.form ?? []) if (extras[f.key]) facts.push([f.label, f.type === 'date' ? fmtDate(extras[f.key]) : extras[f.key]]);
    return { idx, title: String(row.cells[0]), facts: facts.slice(1) };
  });

  /** The row the queue's side panel shows. */
  protected readonly selectedCells = computed(() =>
    this.page()?.queue ? (this.rows().find((x) => this.idOf(x.cells) === this.selectedId())?.cells ?? null) : null,
  );

  // An incident's word ("New", "Acknowledged", "Closed") is coloured as its phase, as on the live register.
  protected tone = (v: string | number) => (this.key() === 'sakuna/incident-reports' ? phaseTone(String(v)) : toneOf(String(v)));
  protected isRef = (v: string | number) => REFERENCE_SHAPE.test(String(v));
  protected initialsOf = (v: string | number) => initials(String(v));
  /** A cell as shown: a Dokyu or Tulong item reads as the app names the service; the row keeps the item. */
  protected readonly label = displayLabel;
  protected shown = (key: string, v: string | number) => (SERVICE_COLS.has(key) ? serviceName(String(v)) : v);
  /** Search finds a cell by what it holds or by what it shows (an item or the app's name for its service). */
  private hit = (key: string, v: string | number, q: string) =>
    String(v).toLowerCase().includes(q) || String(this.shown(key, v)).toLowerCase().includes(q);
}
