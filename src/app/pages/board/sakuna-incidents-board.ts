import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { RegisterItem } from '../../core/incident-register-api';
import { Icon } from '../../core/ui';
import { ExportButtons } from '../live/export-buttons';
import { IncidentSummary } from '../live/incident-summary';
import { LiveIncidentRegister } from '../live/incident-register';
import { CursorPager, ListState } from '../live/live-bits';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs, waited } from './board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';

/** A command case's phases in order (the words Command & response shows). */
const PHASES = ['received', 'validated', 'dispatched', 'responding', 'closure_review', 'closed'];
const PHASE_SHORT: Record<string, string> = {
  received: 'Received',
  validated: 'Validated',
  dispatched: 'Dispatched',
  responding: 'Responding',
  closure_review: 'Closure review',
  closed: 'Closed',
};
const TYPE_ICON: Record<string, string> = {
  sos: 'bell',
  rescue: 'shield',
  flood: 'alert',
  fire: 'alert',
  landslide: 'alert',
  medical: 'heart',
  road: 'pin',
  other: 'dash',
};

/**
 * FE-01 Sakuna › Incident reports board (API builds). The register's logic is the page it replaces
 * ({@link LiveIncidentRegister}: `GET /staff/incident-register` and `/staff/sakuna-analytics/incidents`, the filters,
 * overview links, paging, summary and exports); this is its board layout. The panel shows the selected report and opens
 * its own record, or the validate step under Command & response; every change stays on those pages.
 */
@Component({
  selector: 'app-sakuna-incidents-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, CursorPager, IncidentSummary, ExportButtons, NgTemplateOutlet],
  template: `
    <app-page-frame [tab]="tab" active="incident-reports" title="Incident reports" [board]="true" [live]="true" [figures]="bannerFigures()"
      desc="Every report from the resident app, staff intake and the older app in one place, newest first. Open a report to review it and act. Nothing here replaces a call to 911.">
      @if (canRecord()) { <a inBanner class="btn light" routerLink="/sakuna/command-and-response/intake"><app-icon name="plus" [size]="16" />Record a report</a> }
      @if (canExport()) { <button inBanner type="button" class="btn ghost" [attr.aria-expanded]="exportOpen()" aria-controls="ir-export" (click)="exportOpen.set(!exportOpen())"><app-icon name="download" [size]="16" />Export</button> }
    </app-page-frame>
    <app-board-tabs label="Incident reports sections" [tabs]="chips()" [selected]="'/sakuna/incident-reports'" />
    @if (canExport() && exportOpen()) {
      <div id="ir-export" class="bcard exp">
        @if (view() === 'summary') { @if (analytics()) { <app-export-buttons dataset="incident-analytics" [query]="analyticsQuery()" label="Export this summary" /> } @else { <p class="bnote">The summary is not loaded yet.</p> } }
        @else { <app-export-buttons dataset="incident-register" [query]="exportQuery()" label="Export this list (every matching report, not just this page)" /> }
      </div>
    }

    <section class="bcard toolbar" role="group" aria-label="Filter reports">
      <div class="row">
        <div class="seg" role="group" aria-label="Filter by source">
          @for (s of sources; track s[0]) {
            <button type="button" [class.on]="filters().source === s[0]" [attr.aria-pressed]="filters().source === s[0]" (click)="set({ source: s[0] })">{{ s[1] }}</button>
          }
        </div>
        <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search reports</span>
          <input type="search" placeholder="Search title, barangay or reference" [value]="filters().q ?? ''" (input)="searchSoon($any($event.target).value)" (keyup.enter)="searchNow($any($event.target).value)" /></label>
        <label class="pick"><span class="sr-only">Status</span>
          <select [value]="statusValue()" (change)="setStatus($any($event.target).value)">
            <option value="">Any status</option>
            <optgroup label="Command & response">
              @for (p of phases; track p[0]) { <option [value]="'phase:' + p[0]" [selected]="statusValue() === 'phase:' + p[0]">{{ p[1] }}</option> }
            </optgroup>
            <optgroup label="Older app reports">
              @for (s of legacyStatuses; track s) { <option [value]="'legacy:' + s" [selected]="statusValue() === 'legacy:' + s">{{ s }}</option> }
            </optgroup>
          </select>
        </label>
        <label class="pick"><span>Disaster</span>
          <select [value]="filters().event_id ?? ''" (change)="setDisaster($any($event.target).value)">
            <option value="" [selected]="!filters().event_id">All reports</option>
            <option value="none" [selected]="filters().event_id === 'none'">Not linked to a disaster</option>
            @if (eventUnknown()) { <option [value]="filters().event_id" selected>The chosen disaster</option> }
            @for (d of disasters(); track d.id) { <option [value]="d.id" [selected]="filters().event_id === d.id">{{ d.name }}</option> }
          </select>
        </label>
        <label class="pick"><span>From</span><input type="date" [value]="filters().from ?? ''" [max]="filters().to || null" (change)="set({ from: $any($event.target).value })" /></label>
        <label class="pick"><span>To</span><input type="date" [value]="filters().to ?? ''" [min]="filters().from || null" (change)="set({ to: $any($event.target).value })" /></label>
      </div>
      <div class="row" role="group" aria-label="Filter by type">
        <button type="button" class="filter" [class.on]="!filters().type" [attr.aria-pressed]="!filters().type" (click)="set({ type: '' })">All types</button>
        @for (t of types; track t[0]) {
          <button type="button" class="filter" [class.on]="filters().type === t[0]" [attr.aria-pressed]="filters().type === t[0]" (click)="set({ type: t[0] })">{{ t[1] }}</button>
        }
        @if (filtered()) { <button type="button" class="btn small" (click)="clearFilters()">Clear filters</button> }
      </div>
    </section>
    @if (figuresIgnore() && view() === 'list') { <p class="bnote" role="status">{{ figuresIgnore() }}</p> }
    @if (aError() && view() === 'list') { <p class="bnote" role="status">{{ aError() }}</p> }

    @if (view() === 'summary') {
      <section class="bcard" aria-labelledby="ir-sum" [attr.aria-busy]="aLoading()">
        <div class="bhead"><h2 id="ir-sum">Summary</h2><ng-container [ngTemplateOutlet]="views" /></div>
        @if (listOnly()) { <p class="bnote">The status, disaster and search filters apply to the list only; the summary uses the dates, source, type and barangay.</p> }
        <app-incident-summary [data]="analytics()" [loading]="aLoading()" [error]="aError()" />
      </section>
    } @else {
      @for (n of sourceNotes(); track n) { <p class="notice warn" role="status">{{ n }}</p> }
      <div class="bsplit">
        <section class="bcard" aria-labelledby="ir-h" [attr.aria-busy]="loading()">
          <div class="bhead"><h2 id="ir-h">Reports <span class="bnote">{{ countText() }}</span></h2><ng-container [ngTemplateOutlet]="views" /></div>
          @if (rangeText()) { <p class="bnote" role="status">{{ rangeText() }}</p> }
          @if (denied()) {
            <p class="notice warn" role="status">{{ denied() }}</p>
          } @else {
            <app-list-state [loading]="loading()" [error]="error()" [count]="rows().length" what="incident reports"
              [empty]="filtered() ? 'No reports match these filters.' : 'No incident reports yet. Reports residents send from the app, and reports staff enter, show up here.'" (retry)="load()" />
          }
          @if (rows().length) {
            <div class="scroll-x"><table class="blist" style="min-width: 740px"><caption class="sr-only">Reports</caption>
              <thead><tr><th><span class="sr-only">Type</span></th><th>Report</th><th>Source</th><th>Disaster</th><th>Phase</th><th class="r">Waiting</th></tr></thead>
              <tbody>@for (x of rows(); track x.kind + x.id) {
                <tr [class.on]="isPicked(x)" (click)="pick(x)">
                  <td class="ic"><span [class]="'ico tone-' + sevTone(x)" aria-hidden="true"><app-icon [name]="icon(x)" [size]="16" /></span></td>
                  <td><button type="button" class="rowpick" [attr.aria-pressed]="isPicked(x)" (click)="pick(x); $event.stopPropagation()"><span class="t">{{ x.title || 'Untitled' }}</span></button>
                    <span class="s"><a class="ref" [routerLink]="route(x)" (click)="$event.stopPropagation()">{{ x.ref }}</a> · {{ x.barangay || 'Barangay not recorded' }} · {{ typeLabel(x.type) }}</span></td>
                  <td><span [class]="'tag tone-' + sourceTone(x)">{{ sourceLabel(x) }}</span></td>
                  <td class="disaster">{{ disasterLabel(x) }}</td>
                  <td><span class="bar" aria-hidden="true">@for (p of steps(x); track $index) { <i [class]="p"></i> }</span><span class="s">{{ statusLabel(x) }}</span></td>
                  <td class="r">@if (x.phase !== 'closed' && x.phase !== 'legacy_closed' && x.legacy_status !== 'Closed') { <span class="w">{{ waited(x.received_at) }}</span> }@if (severity(x)) { <span [class]="'tag tone-' + sevTone(x)">{{ severity(x) }}</span> }</td>
                </tr>
              }</tbody>
            </table></div>
          }
          <app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="matched()" [size]="pageSize" [busy]="loading()" label="Pages of incident reports" (prev)="prev()" (next)="more()" />
        </section>
        <aside class="bcard bpanel" aria-label="Selected report">
          @if (picked(); as x) {
            <div class="wrap" style="gap: var(--s-2); align-items: center"><span class="ref">{{ x.ref }}</span>
              @if (severity(x)) { <span [class]="'tag tone-' + sevTone(x)">{{ severity(x) }}</span> }
              <span [class]="'tag dot tone-' + statusTone(x)">{{ statusLabel(x) }}</span></div>
            <h2>{{ x.title || 'Untitled' }}</h2>
            <p class="bnote">{{ x.barangay || 'Barangay not recorded' }} · reported {{ date(x.received_at) }} via {{ sourceLabel(x) }} · {{ waited(x.received_at) }} ago</p>
            @if (x.kind === 'command') {
              <ol class="stages" aria-label="Phase">@for (p of phaseList; track p; let i = $index) {
                <li [class.done]="i < phaseAt(x)" [class.now]="i === phaseAt(x)"><span class="dotc" aria-hidden="true"></span>{{ phaseShort[p] }}</li>
              }</ol>
            } @else {
              <ol class="stages three" aria-label="Status">@for (s of legacyStatuses; track s; let i = $index) {
                <li [class.done]="i < legacyAt(x)" [class.now]="i === legacyAt(x)"><span class="dotc" aria-hidden="true"></span>{{ s }}</li>
              }</ol>
            }
            <dl class="kvs">
              <div><dt>Reporter</dt><dd>{{ x.reporter_name || 'Not recorded' }}</dd></div>
              <div><dt>Category</dt><dd>{{ typeLabel(x.type) }}</dd></div>
              <div><dt>Evidence</dt><dd>{{ x.evidence_count ? x.evidence_count + (x.evidence_count === 1 ? ' file' : ' files') : 'None' }}</dd></div>
              <div><dt>Source</dt><dd>{{ sourceLabel(x) }}</dd></div>
            </dl>
            @if (x.location?.description) {
              <div class="loc"><app-icon name="pin" [size]="16" /><div><span class="bsub">Location</span>@if (x.location?.mode === 'manual' || x.location?.mode === 'device_approximate') { <span class="tag tone-gold">Location unverified</span> }
                <p>{{ x.location?.description }}</p></div></div>
            }
            <div class="bfoot">
              @if (canValidate(x)) {
                <a class="btn primary" [routerLink]="['/sakuna/command-and-response/validate', x.id]">Validate report <app-icon name="arrow" [size]="16" /></a>
                <a class="btn" [routerLink]="route(x)">Open report</a>
              } @else {
                <a class="btn primary" [routerLink]="route(x)">Open report <app-icon name="arrow" [size]="16" /></a>
              }
            </div>
          } @else {
            <p class="bempty">Select a report to see its phase, reporter and location.</p>
          }
        </aside>
      </div>
    }

    <ng-template #views>
      <div class="seg" role="tablist" aria-label="Incident reports views">
        <button type="button" role="tab" [attr.aria-selected]="view() === 'list'" [class.on]="view() === 'list'" (click)="view.set('list')">List</button>
        <button type="button" role="tab" [attr.aria-selected]="view() === 'summary'" [class.on]="view() === 'summary'" (click)="view.set('summary')">Summary</button>
      </div>
    </ng-template>
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .toolbar { gap: var(--s-3); }
    .toolbar .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .pick { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .pick select, .pick input { min-height: var(--ctl-sm); padding: 0 var(--s-2); border-radius: var(--r-pill); border: 1px solid var(--muted); background: var(--white); color: var(--ink); font-size: var(--fs-sm); max-width: 100%; }
    .bsearch { flex: 1 1 220px; }
    .exp { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .bcard h2 .bnote { font-weight: 400; margin-left: var(--s-1); }
    .blist td.ic { width: 1%; padding-right: 0; }
    .ico { width: var(--ctl); height: var(--ctl); border-radius: var(--r-md); display: grid; place-items: center; }
    .blist a.ref { color: var(--muted); text-decoration: underline; text-decoration-color: var(--line); }
    .blist a.ref:hover { color: var(--brand-700); }
    .blist .r { text-align: right; white-space: nowrap; }
    .blist td.r .tag { margin-top: var(--s-1); }
    .w { display: block; color: var(--ink); font-variant-numeric: tabular-nums; }
    .bar { display: flex; gap: var(--s-0); margin-bottom: var(--s-1); }
    .bar i { width: var(--s-4); height: var(--s-1); border-radius: var(--r-pill); background: var(--line); }
    .bar i.done { background: var(--brand); } .bar i.now { background: var(--processing); } .bar i.end { background: var(--green); }
    .bpanel .ref { font-weight: 500; }
    .stages { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--s-1); }
    .stages.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .stages li { display: flex; flex-direction: column; align-items: center; gap: var(--s-1); text-align: center; font-size: var(--fs-2xs); color: var(--muted); }
    .dotc { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--brand-200); background: var(--white); }
    .stages .done .dotc { border-color: var(--brand); background: var(--brand); }
    .stages .now .dotc { border-color: var(--gold-600); background: var(--gold); }
    .stages .now { color: var(--ink); font-weight: 500; }
    .loc { display: flex; gap: var(--s-2); align-items: flex-start; padding: var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); color: var(--muted); }
    .loc > div { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); min-width: 0; }
    .loc p { flex: 1 1 100%; margin: 0; font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; }
    .bfoot .btn.primary { flex: 1 1 auto; justify-content: center; }
  `,
})
export class SakunaIncidentsBoard extends LiveIncidentRegister {
  private readonly who = inject(AccessService);
  protected readonly phaseList = PHASES;
  protected readonly phaseShort = PHASE_SHORT;
  protected readonly waited = waited;
  protected readonly exportOpen = signal(false);

  protected readonly chips = computed(() =>
    groupChips('incident-reports', this.who.current(), { '/sakuna/incident-reports': this.matched() }),
  );
  /** The register's four figures (with their "not in your access" and "your filter" words) as banner cards. */
  protected readonly bannerFigures = computed<BannerFigure[]>(() => this.figures().map(([label, value]) => ({ value, label })));
  /** Staff intake records a report from a call or a walk-in (Command & response). */
  protected readonly canRecord = computed(
    () =>
      canOpenSub(this.who.current(), 'sakuna', 'command-and-response') && can(this.who.current(), 'sakuna', 'Command & response', 'Edit'),
  );

  private readonly pickedKey = signal('');
  protected readonly picked = computed(() => this.rows().find((r) => r.kind + r.id === this.pickedKey()) ?? null);

  constructor() {
    super();
    // The first row is shown in the panel, as on the board; a row that left the list is dropped.
    effect(() => {
      const rows = this.rows();
      untracked(() => {
        if (!rows.some((r) => r.kind + r.id === this.pickedKey())) this.pickedKey.set(rows[0] ? rows[0].kind + rows[0].id : '');
      });
    });
  }

  protected pick(x: RegisterItem) {
    this.pickedKey.set(x.kind + x.id);
  }
  protected isPicked(x: RegisterItem) {
    return this.pickedKey() === x.kind + x.id;
  }
  protected icon(x: RegisterItem) {
    return TYPE_ICON[x.type] ?? 'alert';
  }
  /** The reviewed severity, else what the reporter said. */
  protected severity(x: RegisterItem) {
    const s = x.reviewed_severity || x.reported_urgency;
    return s && s !== 'unknown' ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }
  protected sevTone(x: RegisterItem) {
    const s = (x.reviewed_severity || x.reported_urgency || '').toLowerCase();
    return s === 'critical' || s === 'high' ? 'rose' : s === 'moderate' || s === 'medium' ? 'gold' : 'slate';
  }
  protected phaseAt(x: RegisterItem) {
    const i = PHASES.indexOf(x.phase === 'legacy_closed' ? 'closed' : (x.phase ?? ''));
    return i < 0 ? 0 : i;
  }
  protected legacyAt(x: RegisterItem) {
    const i = (this.legacyStatuses as readonly string[]).indexOf(x.legacy_status ?? '');
    return i < 0 ? 0 : i;
  }
  /** The phase bar: done, now and still to come (a closed case is all done). */
  protected steps(x: RegisterItem): string[] {
    const total = x.kind === 'command' ? PHASES.length : this.legacyStatuses.length;
    const at = x.kind === 'command' ? this.phaseAt(x) : this.legacyAt(x);
    const closed = at === total - 1;
    return Array.from({ length: total }, (_, i) => (closed ? 'end' : i < at ? 'done' : i === at ? 'now' : ''));
  }
  /** Validation is a Command & response step (Verify); the case's own validate page takes it. */
  protected canValidate(x: RegisterItem) {
    const me = this.who.current();
    return (
      x.kind === 'command' &&
      x.phase === 'received' &&
      canOpenSub(me, 'sakuna', 'command-and-response') &&
      can(me, 'sakuna', 'Command & response', 'Verify')
    );
  }
}
