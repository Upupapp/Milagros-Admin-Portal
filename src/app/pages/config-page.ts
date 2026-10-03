import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { download, toCsv } from '../core/csv';
import { TAB_ITEMS, tabByKey } from '../core/nav';
import { Card, Col } from '../core/page-config';
import { PageData } from '../core/page-data';
import { PageStore } from '../core/page-store';
import { idTypeByShort } from '../core/id-types';
import { RECORD_SPECS } from '../core/records';
import { CHECKS, ResidentStore } from '../core/resident-store';
import { pageFor } from '../core/pages';
import { ServiceStore } from '../core/service-store';
import { Icon, initials, toneOf } from '../core/ui';
import { REQUEST_STAGES, WorkflowStore, nextSteps, stageOf } from '../core/workflow';
import { PageFrame } from './page-frame';

type Row = (string | number)[];
interface Field { key: string; label: string; value: string; options: string[] | null; type?: 'textarea' | 'date' | 'time' | 'text'; extra?: boolean }
interface Editor { kind: 'row' | 'card'; idx: number; title: string; fields: Field[] }

const PHOTOS = ['img/hero.jpg', 'img/banner1.jpg', 'img/banner2.jpg', 'img/banner3.jpg', 'img/pagdangan.jpg', 'img/parish.jpg', 'img/coast.jpg', 'img/park.jpg'];
/** A report on the Reports page, and the page whose rows it downloads. */
const REPORT_SOURCE: Record<string, [string, string]> = {
  'Residents by barangay': ['residents', 'resident-registry'], 'Dokyu requests': ['dokyu', 'request-queue'], 'Tulong applications': ['tulong', 'applications'],
  'Incident reports': ['sakuna', 'incident-reports'], Payments: ['payments', 'transactions'], 'Admin activity': ['access', 'audit-log'],
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2027-05-17 becomes 17 May 2027, the same on every device. */
const fmtDate = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : iso; };


/** Renders any sub function from its content: search, filter, add, edit, export, and the queue detail. */
@Component({
  selector: 'app-config-page',
  imports: [PageFrame, Icon, RouterLink],
  template: `
    @if (tab(); as t) {
      @if (page(); as p) {
        <app-page-frame [tab]="t" [active]="slug()" [title]="p.sub" [desc]="p.desc" [stats]="p.stats" />

        <div class="toolbar rise">
          @if (p.cols) {
            <label class="search">
              <span class="sr-only">Search this page</span>
              <app-icon name="search" [size]="16" />
              <input type="search" [value]="query()" (input)="query.set($any($event.target).value); pageNo.set(0)" placeholder="Search this page" />
            </label>
            @if (statuses().length > 1) {
              <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Filter by status">
                @for (s of ['All'].concat(statuses()); track s) {
                  <button type="button" class="filter" [class.on]="status() === s" [attr.aria-pressed]="status() === s" (click)="status.set(s); pageNo.set(0)">{{ s }}</button>
                }
              </div>
            }
          }
          <span style="flex: 1"></span>
          @if (p.cols && canExport()) { <button type="button" class="btn small" (click)="exportCsv()"><app-icon name="doc" [size]="16" />Export CSV</button> }
          @if (canWrite() && addLabel()) { <button type="button" class="btn small primary" (click)="startAdd()">{{ addLabel() }}</button> }
        </div>

        @if (narrowed()) { <p class="notice rise">{{ narrowed() }}</p> }
        @if (notHere()) { <p class="notice rise" role="status">{{ notHere() }} is not in this list: it may be finished, filtered out, or outside your barangays and items. The first record is shown instead.</p> }
        @if (saved()) { <p class="notice ok" role="status">{{ saved() }}</p> }

        @if (editor(); as e) {
          <section class="card stack editor rise" aria-labelledby="e-h">
            <h2 id="e-h">{{ e.title }}</h2>
            <div class="fields">
              @for (f of e.fields; track f.key) {
                <label class="field" [class.wide]="f.type === 'textarea'">{{ f.label }}
                  @if (f.options) {
                    <select [value]="f.value" (change)="setField(f.key, $any($event.target).value)">
                      @for (o of f.options; track o) { <option [value]="o" [selected]="o === f.value">{{ photoLabel(o) }}</option> }
                    </select>
                    @if (f.key === 'img') {
                      <span class="upload">or upload a photo: <input type="file" accept="image/*" (change)="upload($event)" aria-label="Upload a photo" /></span>
                    }
                  } @else if (f.type === 'textarea') {
                    <textarea rows="4" [value]="f.value" (input)="setField(f.key, $any($event.target).value)"></textarea>
                  } @else {
                    <input [type]="f.type ?? 'text'" [value]="f.value" (input)="setField(f.key, $any($event.target).value)" />
                  }
                </label>
              }
            </div>
            <div class="wrap" style="gap: var(--s-2)">
              <button type="button" class="btn primary" [disabled]="!editorValid()" (click)="save()">Save</button>
              <button type="button" class="btn" (click)="editor.set(null)">Cancel</button>
              @if (e.idx >= 0) { <button type="button" class="btn danger" (click)="remove()">Remove</button> }
            </div>
            <span class="muted">Saved for this session only. There is no backend yet.</span>
          </section>
        }

        @if (p.cols) {
          <div class="wrap" style="gap: var(--s-3); align-items: flex-start">
            <section class="card stack rise d2" style="flex: 999 1 520px; min-width: 0; gap: var(--s-2)" aria-labelledby="t-h">
              <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
                <h2 id="t-h">{{ p.title }}</h2>
                <span class="muted">{{ rows().length }} shown · {{ p.hint }}</span>
              </div>
              <div class="scroll-x">
                <table style="min-width: 640px">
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
                          <td>
                            @switch (c.type) {
                              @case ('name') {
                                <span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar tone-blue">{{ initialsOf(row.cells[i]) }}</span>
                                  @if (i === 0) { <button type="button" class="link" (click)="openRow(row); $event.stopPropagation()">{{ row.cells[i] }}</button> } @else { <span style="font-weight: 500">{{ row.cells[i] }}</span> }
                                </span>
                              }
                              @case ('bold') {
                                @if (i === 0) { <button type="button" class="link" (click)="openRow(row); $event.stopPropagation()">{{ row.cells[i] }}</button> } @else { <span style="font-weight: 500">{{ row.cells[i] }}</span> }
                              }
                              @case ('muted') { <span style="color: var(--muted)">{{ row.cells[i] }}</span> }
                              @case ('pill') { <span class="pill" [class]="'pill tone-' + tone(row.cells[i])">{{ row.cells[i] }}</span> }
                              @case ('bar') {
                                <span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="track" style="width: 90px"><span class="grow" [style.width.%]="row.cells[row.cells.length - 1]" style="background: var(--blue-300)"></span></span><span style="color: var(--slate)">{{ row.cells[i] }}</span></span>
                              }
                              @default { <span style="color: var(--slate)">{{ row.cells[i] }}</span> }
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
              @if (pageCount() > 1) {
                <nav class="pager" aria-label="Pages of rows">
                  <span class="muted">{{ pageStart() + 1 }} to {{ pageEnd() }} of {{ rows().length }}</span>
                  <button type="button" class="btn small" [disabled]="pageStart() === 0" (click)="pageNo.set(pageStart() / pageSize - 1)">Previous</button>
                  <span class="muted">Page {{ pageStart() / pageSize + 1 }} of {{ pageCount() }}</span>
                  <button type="button" class="btn small" [disabled]="pageStart() / pageSize >= pageCount() - 1" (click)="pageNo.set(pageStart() / pageSize + 1)">Next</button>
                </nav>
              }
              @if (!rows().length) { <p class="empty">Nothing matches here. Clear the search or filter, or check your barangays and items.</p> }
              @if (p.note) { <p class="muted" style="line-height: 1.5; margin-top: var(--s-1)">{{ p.note }}</p> }
            </section>

            @if (detail(); as d) {
              <section class="card stack rise d3" style="flex: 1 1 320px; gap: var(--s-3)" aria-labelledby="d-h" aria-live="polite">
                <div class="stack" style="gap: var(--s-1)">
                  <span class="muted">{{ d.id }}</span>
                  <h2 id="d-h" style="font-size: var(--fs-lg)">{{ d.title }}</h2>
                  <span style="font-size: var(--fs-sm); color: var(--slate)">{{ d.meta }}</span>
                </div>
                <span class="pill" [class]="'pill tone-' + tone(d.status)" style="align-self: flex-start">{{ d.status }}</span>
                @if (d.stage >= 0) {
                  <ol class="steps">
                    @for (st of stages; track st; let i = $index) { <li [class.done]="i <= d.stage" [class.now]="i === d.stage"><span class="dot"></span>{{ st }}</li> }
                  </ol>
                }
                @if (d.checks.length) {
                  <div class="stack" style="gap: var(--s-2)">
                    @for (c of d.checks; track c.label) {
                      <div class="wrap" style="align-items: center; gap: var(--s-2); font-size: var(--fs-sm); flex-wrap: nowrap">
                        <span class="chip" [class]="'chip tone-' + (c.ok ? 'green' : 'gold')" style="width: 26px; height: 26px; border-radius: var(--r-sm)"><app-icon [name]="c.ok ? 'tick' : 'alert'" [size]="14" /></span>
                        <span style="flex: 1; color: var(--text)">{{ c.label }}</span><span class="muted">{{ c.note }}</span>
                      </div>
                    }
                  </div>
                }
                @if (d.review && d.steps.length) {
                  <p class="muted" style="line-height: 1.5">The review goes through the details, the ID, the face check and residency, then approves or rejects with a reason.</p>
                  @if (d.blocked) { <p class="muted" style="line-height: 1.5">{{ d.blocked }}</p> } @else { <a class="btn primary" [routerLink]="d.review" style="align-self: flex-start">Start the review</a> }
                  @if (d.page) { <a class="btn small" [routerLink]="d.page" style="align-self: flex-start">Open the full record</a> }
                } @else if (d.page) {
                  <!-- Every step is taken on the record's own page, where its checks and questions are. -->
                  <p class="muted" style="line-height: 1.5">{{ d.review && d.status === 'Under Review' ? 'On hold as a possible duplicate. It is settled under Duplicate accounts.' : d.steps.length ? 'Next: ' + d.next + '.' : 'Nothing more to do on this record.' }}</p>
                  <a class="btn" [class.primary]="d.steps.length > 0" [routerLink]="d.page" style="align-self: flex-start">Open the full record</a>
                  @if (d.blocked) { <p class="muted" style="line-height: 1.5">{{ d.blocked }}</p> }
                } @else {
                  <p class="muted">Nothing more to do on this record.</p>
                }
              </section>
            }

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
          <section class="cards" [attr.aria-label]="p.sub">
            @for (c of cards(); track $index; let i = $index) {
              <article class="tile rise lift d2">
                @if (c.img) { <div class="zoom"><img [src]="c.img" [alt]="c.alt ?? ''" loading="lazy" /></div> }
                <div class="stack" style="gap: var(--s-2); padding: var(--s-3)">
                  <div class="wrap" style="justify-content: space-between; align-items: center; gap: var(--s-2)">
                    @if (c.tag) { <span class="pill plain tone-blue" style="font-weight: 400">{{ c.tag }}</span> }
                    @if (c.status) { <span class="pill" [class]="'pill tone-' + tone(c.status)">{{ c.status }}</span> }
                  </div>
                  <h2 style="font-size: var(--fs-md); font-weight: 500; line-height: 1.4">{{ c.title }}</h2>
                  @if (c.sub) { <span style="font-size: var(--fs-sm); color: var(--slate)">{{ c.sub }}</span> }
                  @if (c.extra?.['date']) { <span class="when"><app-icon name="calendar" [size]="14" />{{ dateOf(c) }}</span> }
                  @if (c.extra?.['body']) { <p class="body">{{ c.extra?.['body'] }}</p> }
                  @for (line of c.lines ?? []; track $index; let first = $first) {
                    <span [style.font-weight]="first ? 500 : 400" [style.color]="first ? 'var(--ink)' : 'var(--slate)'" style="font-size: var(--fs-sm)">{{ line }}</span>
                  }
                  @if (previews()) { <a class="btn small" style="align-self: flex-start" [routerLink]="['/', t.key, slug(), c.title]">Preview in the app</a> }
                  @if (canWrite()) {
                    <div class="wrap" style="gap: var(--s-2)">
                      <button type="button" class="btn small" (click)="startEditCard(i)">{{ p.rowAction || 'Edit' }}</button>
                      <button type="button" class="btn small" [disabled]="i === 0" (click)="moveCard(i, -1)" [attr.aria-label]="'Move ' + c.title + ' earlier'">Earlier</button>
                      <button type="button" class="btn small" [disabled]="i === cards().length - 1" (click)="moveCard(i, 1)" [attr.aria-label]="'Move ' + c.title + ' later'">Later</button>
                    </div>
                  }
                </div>
              </article>
            }
          </section>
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
    .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-sm); }
    .filter { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-xs); cursor: pointer; } .filter.on { border-color: var(--blue); background: var(--blue-50); color: var(--blue-800); font-weight: 500; }
    .notice { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--blue-50); color: var(--blue-800); font-size: var(--fs-sm); } .notice.ok { background: var(--green-50); color: var(--green); }
    .empty { padding: var(--s-3); border-radius: var(--r-md); background: var(--paper); color: var(--muted); font-size: var(--fs-sm); }
    .editor { gap: var(--s-3); border-color: var(--blue-100); box-shadow: 0 12px 28px rgba(11, 23, 48, .08); }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-2); }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field.wide { grid-column: 1 / -1; } .field textarea { padding: var(--s-2) var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; color: var(--ink); font-size: var(--fs-md); line-height: 1.5; resize: vertical; }
    .when { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--blue-800); } .body { font-size: var(--fs-sm); line-height: 1.5; color: var(--slate); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .field input, .field select { min-height: var(--ctl); padding: 0 var(--s-2); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: var(--fs-md); }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--s-3); }
    .tile { display: flex; flex-direction: column; border-radius: var(--radius); background: var(--white); border: 1px solid var(--line); overflow: hidden; }
    .tile .zoom { aspect-ratio: 16 / 9; } .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .facts { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); } .facts div { display: flex; flex-direction: column; gap: var(--s-0); } .facts dt { font-size: var(--fs-xs); color: var(--muted); } .facts dd { margin: 0; font-size: var(--fs-md); white-space: pre-line; overflow-wrap: anywhere; }
    .upload { font-size: var(--fs-xs); color: var(--muted); }
    .pager { display: flex; align-items: center; justify-content: flex-end; gap: var(--s-2); padding-top: var(--s-2); }
    tr.pick { cursor: pointer; } tr.sel, tr.sel:hover { background: var(--blue-50); }
    .link { min-height: var(--ctl); padding: 0; border: 0; background: transparent; color: var(--ink); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; text-align: left; }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .steps li { display: flex; align-items: center; gap: var(--s-2); } .steps .dot { width: 12px; height: 12px; border-radius: 50%; border: 2px solid #cbd5e1; flex: none; }
    .steps li.done .dot { background: var(--blue); border-color: var(--blue); } .steps li.now { color: var(--ink); font-weight: 500; }
  `,
})
export class ConfigPage {
  private readonly route = inject(ActivatedRoute);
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
  protected readonly stages = REQUEST_STAGES;
  private readonly params = toSignal(this.route.paramMap.pipe(map((p) => ({ tab: p.get('tab') ?? '', sub: p.get('sub') ?? '' }))), { initialValue: { tab: '', sub: '' } });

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
    // An advisory is written under Advisories & alerts; this button goes there.
    if (this.key() === 'sakuna/incident-reports') return canOpenSub(this.access.current(), 'sakuna', 'advisories-and-alerts') ? 'Send advisory' : '';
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

  protected readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const want = this.status();
    const i = this.col('status');
    const width = this.page()?.cols?.length ?? 0;
    return this.scoped().filter(({ cells }) => {
      if (want !== 'All' && i >= 0 && String(cells[i]) !== want) return false;
      return !q || cells.slice(0, width).some((c) => String(c).toLowerCase().includes(q));
    });
  });

  /** One scroll per page: tables show ten rows at a time. */
  protected readonly pageNo = signal(0);
  protected readonly pageSize = 10;
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.rows().length / this.pageSize)));
  protected readonly pageStart = computed(() => Math.min(this.pageNo(), this.pageCount() - 1) * this.pageSize);
  protected readonly pageEnd = computed(() => Math.min(this.pageStart() + this.pageSize, this.rows().length));
  protected readonly pageRows = computed(() => this.rows().slice(this.pageStart(), this.pageEnd()));

  protected readonly cards = computed(() => this.pages.cards(this.key(), this.page()?.cards ?? []));

  protected readonly narrowed = computed(() => {
    const tab = this.tab();
    const p = this.page();
    if (!tab || !p?.cols) return '';
    const allowed = this.access.barangaysFor(tab);
    if (allowed && this.col('barangay') >= 0) return allowed.length ? 'Showing only Brgy. ' + allowed.join(', ') + '.' : 'This barangay is outside your scope.';
    return '';
  });

  protected exportCsv() {
    const p = this.page();
    if (!p?.cols) return;
    download(this.key().replace('/', '-') + '.csv', toCsv(p.cols.map((c) => c.head), this.rows().map((r) => r.cells.slice(0, p.cols!.length))));
    this.saved.set('Exported ' + this.rows().length + ' rows. The file holds only what you can see here.');
  }

  // ----- adding and editing

  private optionsFor(c: Col): string[] | null {
    const tab = this.tab()!;
    // The 27 barangays are fixed by law and the census: under Settings their name cannot be changed.
    if (c.key === 'barangay' && this.key() === 'settings/barangays') return null;
    if (c.key === 'barangay') return this.access.barangaysFor(tab) ?? BARANGAYS.map((b) => b.name);
    if (c.key === 'item' && TAB_ITEMS[tab.key]) return TAB_ITEMS[tab.key].flatMap((g) => g.items).filter((i) => can(this.access.current(), tab.key, i, 'View'));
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
      this.editor.set({ kind: 'row', idx: -1, title: this.addLabel(), fields: [...p.cols.map((c) => { const options = c.key === 'status' && spec ? [first] : this.optionsFor(c); return { key: c.key, label: c.head, value: options?.[0] ?? '', options }; }), ...this.extraFields({})] });
    } else {
      this.editor.set({ kind: 'card', idx: -1, title: this.addLabel(), fields: this.cardFields({ title: '', status: this.cards()[0]?.status }) });
    }
    this.saved.set('');
  }

  protected startEdit(idx: number) {
    const p = this.page()!;
    const cells = this.pages.rows(this.key(), p.rows ?? [])[idx];
    if (!cells || !p.cols) return;
    this.editor.set({ kind: 'row', idx, title: (p.rowAction ?? 'Edit') + ': ' + cells[0], fields: [...p.cols.map((c, i) => ({ key: c.key, label: c.head, value: String(cells[i]), options: c.key === 'status' && RECORD_SPECS[this.key()] ? [String(cells[i])] : this.optionsFor(c) })), ...this.extraFields(this.pages.extras(this.key(), String(cells[0])))] });
    this.saved.set('');
  }

  private extraFields(values: Record<string, string>): Field[] {
    return (this.page()?.form ?? []).map((f) => ({ key: f.key, label: f.label, value: values[f.key] ?? '', options: null, type: f.type, extra: true }));
  }

  protected dateOf(c: Card) {
    const e = c.extra ?? {};
    return fmtDate(e['date']) + (e['time'] ? ', ' + e['time'] : '');
  }

  /** A row's button: download a report, or open the edit form. */
  protected rowClick(row: { cells: Row; idx: number }) {
    const source = this.isReports() ? REPORT_SOURCE[String(row.cells[0])] : undefined;
    if (this.isReports()) {
      if (!this.canExport()) return;
      if (!source) return void this.saved.set('"' + row.cells[0] + '" has no data behind it yet in this demo.');
      if (!canOpenSub(this.access.current(), source[0], source[1])) return void this.saved.set('"' + row.cells[0] + '" comes from a page that is not in your access, so there is nothing to download.');
    }
    // A service or program made in the portal is changed in the builder, not in a one-line form.
    const made = this.services.byName(this.params().tab, String(row.cells[0]));
    if (made && /catalogue|programs/.test(this.params().sub)) return void this.router.navigate(['/services', made.key]);
    if (!source) return this.startEdit(row.idx);
    const p = pageFor(source[0], source[1])!;
    const rows = this.data.rows(source[0], source[1]).map((r) => r.cells.slice(0, p.cols!.length));
    download(source.join('-') + '.csv', toCsv(p.cols!.map((c) => c.head), rows));
    this.saved.set('Downloaded "' + row.cells[0] + '": ' + rows.length + ' rows, limited to what you can open.');
  }

  private cardFields(c: Card): Field[] {
    const statuses = Array.from(new Set((this.page()?.cards ?? []).map((x) => x.status).filter((x): x is string => !!x)));
    const fields: Field[] = [{ key: 'title', label: 'Title', value: c.title, options: null }];
    if (c.lines) c.lines.forEach((line, i) => fields.push({ key: 'line' + i, label: i === 0 ? 'Name' : 'Role or detail', value: line, options: null }));
    else fields.push({ key: 'sub', label: 'Caption', value: c.sub ?? '', options: null });
    if ((this.page()?.cards ?? []).some((x) => x.tag)) fields.push({ key: 'tag', label: 'Category', value: c.tag ?? '', options: null });
    if (statuses.length) fields.push({ key: 'status', label: 'Status', value: c.status ?? statuses[0], options: Array.from(new Set([...statuses, 'Draft'])) });
    if ((this.page()?.cards ?? []).some((x) => x.img)) fields.push({ key: 'img', label: 'Photo', value: c.img ?? PHOTOS[0], options: c.img && !PHOTOS.includes(c.img) ? [c.img, ...PHOTOS] : PHOTOS });
    return [...fields, ...this.extraFields(c.extra ?? {})];
  }

  protected startEditCard(idx: number) {
    const c = this.cards()[idx];
    this.editor.set({ kind: 'card', idx, title: (this.page()?.rowAction ?? 'Edit') + ': ' + c.title, fields: this.cardFields(c) });
    this.saved.set('');
  }

  protected photoLabel(o: string) {
    return o.startsWith('data:') ? 'Uploaded photo (this session)' : o.replace(/^img\//, '');
  }

  /** Reads a chosen image into the form. It stays in this browser tab; nothing is sent anywhere. */
  protected upload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      this.editor.update((e) => (e ? { ...e, fields: e.fields.map((f) => (f.key === 'img' ? { ...f, value: url, options: [url, ...(f.options ?? []).filter((o) => !o.startsWith('data:'))] } : f)) } : e));
    };
    reader.readAsDataURL(file);
  }

  protected setField(key: string, value: string) {
    this.editor.update((e) => (e ? { ...e, fields: e.fields.map((f) => (f.key === key ? { ...f, value } : f)) } : e));
  }

  protected readonly editorValid = computed(() => !!this.editor()?.fields[0].value.trim());

  protected save() {
    const e = this.editor();
    const p = this.page();
    if (!e || !p || !this.canWrite() || !this.editorValid()) return;
    if (e.kind === 'row' && e.idx >= 0 && !this.canEditRow({ cells: this.pages.rows(this.key(), p.rows ?? [])[e.idx] ?? [] })) return;
    // Two records on one list cannot share the name that identifies them.
    const idCol = RECORD_SPECS[this.key()] ? this.col(RECORD_SPECS[this.key()].id) : -1;
    if (e.kind === 'row' && idCol >= 0 && this.pages.rows(this.key(), p.rows ?? []).some((r, i) => i !== e.idx && String(r[idCol]).trim().toLowerCase() === e.fields[idCol].value.trim().toLowerCase())) return void this.saved.set('There is already a ' + RECORD_SPECS[this.key()].noun.toLowerCase() + ' called "' + e.fields[idCol].value.trim() + '". Give this one a different name.');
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
      if (p.hasPct && bar >= 0) { const max = Math.max(1, ...all.map((r) => num(r[bar]))); for (const r of all) r[r.length - 1] = String(r[bar]).includes('%') ? Math.min(100, num(r[bar])) : Math.round((num(r[bar]) / max) * 100); }
      this.pages.setRows(this.key(), all);
    } else {
      const all = [...this.cards()];
      const get = (k: string) => e.fields.find((f) => f.key === k)?.value.trim();
      const base: Card = e.idx >= 0 ? { ...all[e.idx] } : { title: '' };
      const lines = e.fields.filter((f) => f.key.startsWith('line')).map((f) => f.value.trim());
      const extra = Object.fromEntries(e.fields.filter((f) => f.extra).map((f) => [f.key, f.value.trim()]));
      const card: Card = { ...base, extra: { ...base.extra, ...extra }, title: name, sub: get('sub') ?? base.sub, tag: get('tag') ?? base.tag, status: get('status') ?? base.status, img: get('img') ?? base.img, lines: lines.length ? lines : base.lines };
      if (get('img') && get('img') !== base.img) card.alt = 'LGU photo for ' + name;
      if (e.idx >= 0) all[e.idx] = card;
      else all.unshift(card);
      this.pages.setCards(this.key(), all);
    }
    this.store.note(who, (e.idx >= 0 ? 'changed ' : 'added ') + name + ' in ' + p.sub + '.');
    this.saved.set((e.idx >= 0 ? 'Saved ' : 'Added ') + name + '.');
    this.editor.set(null);
  }

  protected remove() {
    const e = this.editor();
    const p = this.page();
    if (!e || !p || e.idx < 0 || !this.canWrite()) return;
    if (e.kind === 'row' && !this.canEditRow({ cells: this.pages.rows(this.key(), p.rows ?? [])[e.idx] ?? [] })) return;
    const name = e.fields[0].value;
    if (e.kind === 'row') this.pages.setRows(this.key(), this.pages.rows(this.key(), p.rows ?? []).filter((_, i) => i !== e.idx));
    else this.pages.setCards(this.key(), this.cards().filter((_, i) => i !== e.idx));
    this.store.note(this.access.actor(), 'removed ' + name + ' from ' + p.sub + '.');
    this.saved.set('Removed ' + name + '.');
    this.editor.set(null);
  }

  protected moveCard(i: number, by: number) {
    const all = [...this.cards()];
    const j = i + by;
    if (j < 0 || j >= all.length || !this.canWrite()) return;
    [all[i], all[j]] = [all[j], all[i]];
    this.pages.setCards(this.key(), all);
    this.saved.set('Moved ' + all[j].title + '. Residents see this order.');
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
  protected readonly notHere = computed(() => { const o = this.opened(); return o && !this.picked() && this.page()?.queue && !this.rows().some((r) => this.idOf(r.cells) === o) ? o : ''; });

  protected pick(id: string) {
    this.picked.set(id);
  }

  /** Pages whose rows open a page of their own. */
  private static readonly LINKED = ['residents/resident-registry', 'residents/verification-queue', 'residents/rejected-and-appeals', 'residents/households', 'digital-id/resident-ids', 'digital-id/government-id-wallet', 'digital-id/qr-scan-log'];
  protected readonly linked = computed(() => ConfigPage.LINKED.includes(this.key()) || (!!RECORD_SPECS[this.key()] && !this.page()?.queue));
  /** Where a row of a Residents or Digital ID list leads. */
  protected linkOf(row: { cells: Row; idx: number }): { path: (string | number)[]; query?: Record<string, string> } | null {
    const key = this.key();
    const first = String(row.cells[0]);
    const spec = RECORD_SPECS[key];
    if (spec) return { path: ['/', this.params().tab, this.params().sub, String(row.cells[this.col(spec.id)])] };
    if (key === 'digital-id/government-id-wallet') { const t = idTypeByShort(first); return t ? { path: ['/digital-id/wallet', t.key] } : null; }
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

  /** The selected record, with the steps this person may take on it. */
  protected readonly detail = computed(() => {
    const p = this.page();
    const tab = this.tab();
    if (!p?.queue || !tab) return null;
    const r = this.rows().find((x) => this.idOf(x.cells) === this.selectedId())?.cells;
    if (!r) return null;
    const get = (k: string) => (this.col(k) >= 0 ? String(r[this.col(k)]) : '');
    const person = this.access.current();
    const status = get('status');
    // Dokyu and Tulong grant per service or program; the others grant per sub function.
    const item = TAB_ITEMS[tab.key] ? get('item') : p.sub;
    const steps = nextSteps(tab.key, status).map((s) => ({ ...s, allowed: can(person, tab.key, item, s.action) }));
    const missing = Array.from(new Set(steps.filter((s) => !s.allowed).map((s) => s.action)));
    const c = CHECKS[get('name')] ?? [true, true, true];
    return {
      id: this.idOf(r),
      // Dokyu requests and Tulong applications have their own page.
      page: tab.key === 'dokyu' || tab.key === 'tulong' ? ['/requests', tab.key, this.idOf(r)] : tab.key === 'residents' && this.residents.byName(get('name')) ? ['/residents/resident', this.residents.byName(get('name'))!.id] : RECORD_SPECS[this.key()] ? ['/', tab.key, this.params().sub, this.idOf(r)] : null,
      // A resident is verified through the review, never with one click.
      review: tab.key === 'residents' && this.residents.byName(get('name')) ? ['/residents/resident', this.residents.byName(get('name'))!.id, 'review'] : null,
      title: get('item') || get('title') || get('name'),
      meta: [get('resident'), get('barangay') && 'Brgy. ' + get('barangay'), get('place'), get('idType')].filter(Boolean).join(' · '),
      status,
      stage: tab.key === 'dokyu' || tab.key === 'tulong' ? stageOf(status) : -1,
      checks: tab.key === 'residents'
        ? [{ label: 'ID photo matches the selfie', ok: c[0], note: c[0] ? 'Matches' : 'Blurry photo' }, { label: 'Address is in the barangay', ok: c[1], note: c[1] ? 'Confirmed' : 'Purok unclear' }, { label: 'No duplicate account', ok: c[2], note: c[2] ? 'None found' : 'Possible duplicate' }]
        : [],
      steps,
      next: steps.filter((x) => !x.danger).map((x) => x.label.toLowerCase()).join(', or '),
      blocked: missing.length ? 'You can view this, but your access does not include: ' + missing.join(', ') + '.' : '',
    };
  });

  protected tone = (v: string | number) => toneOf(String(v));
  protected initialsOf = (v: string | number) => initials(String(v));
}
