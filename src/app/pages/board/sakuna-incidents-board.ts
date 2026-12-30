import {
  Component,
  DestroyRef,
  ElementRef,
  Injectable,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { RegisterItem, residentStatus, reviewedNoTeam } from '../../core/incident-register-api';
import { Icon } from '../../core/ui';
import { ExportButtons } from '../live/export-buttons';
import { IncidentSummary } from '../live/incident-summary';
import { LiveIncidentRegister } from '../live/incident-register';
import { AsOf, CursorPager, ListState } from '../live/live-bits';
import { showPanel } from '../live/split-css';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs, waited } from './board-kit';
import { FilterPanel } from '../filter-panel';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';
import { IncidentMap, MapPin } from '../live/incident-map';
import { IncidentPanel, IncidentPanelView, incidentSeverity } from './incident-panel';
import { IncidentProgress, StepProgress, statusStepStates } from '../step-progress';
import { load, save } from '../../core/persist';
import { mapPoint } from '../../core/centre-map';
import { NavHistory } from '../../core/nav-history';
import { phaseTone, residentView } from '../../core/status';
import { RowOpen } from '../row-open';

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
 * The report the person left the list with, whether its details stood open, and the reports ticked for a disaster (`link`).
 * In memory, and for that person only.
 */
@Injectable({ providedIn: 'root' })
class ReportLeft {
  was: { person: string; key: string; opened: boolean; link: string; ticked: ReadonlySet<string> } | null = null;
}

/**
 * FE-01 Sakuna › Incident reports board (API builds). The register's logic is the page it replaces
 * ({@link LiveIncidentRegister}: `GET /staff/incident-register` and `/staff/sakuna-analytics/incidents`, the filters,
 * overview links, paging, summary and exports); this is its board layout. The panel shows the selected report and opens
 * its own record, or the validate step under Command & response; every change stays on those pages.
 */
@Component({
  selector: 'app-sakuna-incidents-board',
  imports: [
    RowOpen,
    PageFrame,
    BoardTabs,
    RouterLink,
    Icon,
    AsOf,
    ListState,
    CursorPager,
    IncidentSummary,
    ExportButtons,
    NgTemplateOutlet,
    IncidentMap,
    FilterPanel,
    IncidentPanel,
    IncidentProgress,
    StepProgress,
  ],
  template: `
    <app-page-frame [tab]="tab" active="incident-reports" title="Incident reports" [board]="true" [live]="true" [figures]="bannerFigures()"
      desc="Every incident report, newest first." [asks]="canRecord() ? '' : 'To add a report, call the MDRRMO: they record it.'">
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

    <!-- Board 3 (owner, 30 Nov 2026), tidied by the designer (9 Dec 2026). Picker B (owner, 11 Dec 2026): square fields,
         no pills. Row 1 says what you are looking for (search, phase) and holds the Filters panel (type, disaster and the
         dates, the less-used filters), then Clear filters and, at its right end, the view switch (owner, 11 Dec 2026: no
         row holds only the switch). Each field
         keeps its visible name inside it ("Phase", "From"). One bar per page (owner, 11 Dec 2026): Source is a dropdown
         beside Phase, not a second bar under the sections. -->
    <section class="bcard toolbar" role="group" aria-label="Filter reports">
      <div class="frow">
        <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search reports</span>
          <input type="search" placeholder="Reference, title or barangay" [value]="filters().q ?? ''" (input)="searchSoon($any($event.target).value)" (keyup.enter)="searchNow($any($event.target).value)" /></label>
        <label class="fp"><span class="pl">Phase</span>
          <select [value]="statusValue()" (change)="setStatus($any($event.target).value)">
            <option value="">Any phase</option>
            <option value="open" [selected]="statusValue() === 'open'">Open (not closed yet)</option>
            <!-- Owner (16 Dec 2026): the six phases only; Milagros has no older-app reports, so their group is gone. -->
            @for (p of phases; track p[0]) { <option [value]="'phase:' + p[0]" [selected]="statusValue() === 'phase:' + p[0]">{{ p[1] }}</option> }
          </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
        </label>
        <label class="fp"><span class="pl">Source</span>
          <select aria-label="Filter by source" (change)="pickSource($any($event.target).value)">
            @for (s of sources; track s[0]) { <option [value]="s[0]" [selected]="(filters().source ?? '') === s[0]">{{ s[1] }}</option> }
          </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
        </label>
        <app-filter-panel [active]="panelOn()" [results]="matched()" [noun]="['report', 'reports']" align="right" (clear)="clearExtras()">
          <label class="fp"><span class="pl">Type</span>
            <select [value]="filters().type ?? ''" (change)="set({ type: $any($event.target).value })">
              <option value="" [selected]="!filters().type">All types</option>
              @for (t of types; track t[0]) { <option [value]="t[0]" [selected]="filters().type === t[0]">{{ t[1] }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
          <!-- Owner (17 Dec 2026): with no disaster recorded the filter could only say "not linked", so it shows once there is one. -->
          @if (disasters().length || filters().event_id) {
          <label class="fp"><span class="pl">Disaster</span>
            <select [value]="filters().event_id ?? ''" (change)="setDisaster($any($event.target).value)">
              <option value="" [selected]="!filters().event_id">All reports</option>
              <option value="none" [selected]="filters().event_id === 'none'">Not linked to a disaster</option>
              @if (eventUnknown()) { <option [value]="filters().event_id" selected>The chosen disaster</option> }
              @for (d of disasters(); track d.id) { <option [value]="d.id" [selected]="filters().event_id === d.id">{{ d.name }}</option> }
            </select><span class="chev" aria-hidden="true"><app-icon name="down" [size]="14" /></span>
          </label>
          }
          <h3>Received between</h3>
          <div class="dates" role="group" aria-label="Received between">
            <label class="fp"><span class="pl">From</span><input type="date" [value]="filters().from ?? ''" [max]="filters().to || null" (change)="set({ from: $any($event.target).value })" /></label>
            <label class="fp"><span class="pl">To</span><input type="date" [value]="filters().to ?? ''" [min]="filters().from || null" (change)="set({ to: $any($event.target).value })" /></label>
          </div>
        </app-filter-panel>
        @if (filtered()) { <button type="button" class="btn small clear" (click)="clearFilters()">Clear filters</button> }
        @if (view() === 'list') {
          <div class="seg layout" role="group" aria-label="Show">
            <button type="button" [class.on]="layout() === 'map'" [attr.aria-pressed]="layout() === 'map'" (click)="setLayout('map')">Map and list</button>
            <button type="button" [class.on]="layout() === 'list'" [attr.aria-pressed]="layout() === 'list'" (click)="setLayout('list')">List only</button>
          </div>
        }
      </div>
    </section>
    @if (figuresIgnore() && view() === 'list') { <p class="bnote" role="status">{{ figuresIgnore() }}</p> }
    @if (figuresNote(); as why) { <p class="bnote dfor" role="status">{{ why }} @if (aError()) { <button type="button" class="btn small" [disabled]="aLoading()" (click)="loadAnalytics()">Try again</button> }</p> }

    @if (view() === 'summary') {
      <section class="bcard" aria-labelledby="ir-sum" [attr.aria-busy]="aLoading()">
        <div class="bhead"><h2 id="ir-sum">Summary</h2><ng-container [ngTemplateOutlet]="views" /></div>
        @if (listOnly()) { <p class="bnote">The status, disaster and search filters apply to the list only; the summary uses the dates, source, type and barangay.</p> }
        @if (aDenied()) { <p class="notice warn" role="status">{{ aDenied() }}</p> }
        @if (aFailure()) { <app-list-state [error]="aFailure()" [count]="1" (retry)="loadAnalytics()" /> }
        <app-incident-summary [data]="analytics()" [loading]="aLoading()" />
      </section>
    } @else {
      @if (addressNote()) { <p class="notice warn" role="status">{{ addressNote() }}</p> }
      @for (n of sourceNotes(); track n) { <p class="notice warn" role="status">{{ n }}</p> }
      @if (layout() === 'map') {
        <!-- With no report to map (15 Dec 2026), the empty tall map is dropped and the list takes the row: no empty card.
             The same when no report on the page has a location (edge matrix O5), where one line says so.
             Live run L2.9 (25 Dec 2026): one click opens the report's details here too. With no map they stand beside the list,
             as in "List only"; with one, over the map. A short list goes on top, with the map and the details under it. -->
        <div [class.bsplit]="!mapped()" [class.few]="!mapped() && (few() || !rows().length)">
        <div class="mapsplit" [class.solo]="!mapped()" [class.few]="mapped() && few()" [class.opened]="mapped() && !few() && detailed()">
          @if (mapped()) {
          <div class="mapside">
          @if (detailed()) { <ng-container [ngTemplateOutlet]="details" [ngTemplateOutletContext]="{ closes: !few() }" /> }
          <section class="bcard mapcard" aria-labelledby="ir-map-h">
            <h2 id="ir-map-h" class="sr-only">Map of the reports on this page</h2>
            <app-incident-map name="Map of the reports on this page" shape="tall" [pins]="pins()" [(selected)]="pickedKey" [card]="few() || !detailed()" emptyText="No report on this page has a location.">
              <span>{{ locatedLine() }}</span>
            </app-incident-map>
          </section>
          </div>
          }
          <section class="bcard" aria-labelledby="ir-h2" [attr.aria-busy]="loading()">
            <div class="bhead"><h2 id="ir-h2">Reports @if (!paged()) { <span class="bnote">{{ countText() }}</span> }</h2><ng-container [ngTemplateOutlet]="views" /><app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="matched()" [size]="pageSize" [busy]="loading()" label="Pages of incident reports" (prev)="prev()" (next)="more()" /></div>
            @if (rangeText()) { <p class="bnote" role="status">{{ rangeText() }}</p> }
            @if (rows().length && !mapped()) { <p class="bnote" role="status">{{ locatedLine() }}, so there is no map to show.</p> }
            @if (filters().event_id === 'none') { <p class="notice link-how" role="note">These reports are not linked to a disaster. @if (canBulkLink()) { Tick the ones that belong to {{ linkName() }}, then link them all at once; older-app reports are linked on their own pages. } @else { To link one, open it, choose the disaster in its Disaster box, then press Save. }</p> }
            <ng-container [ngTemplateOutlet]="linkbar" />
            @if (chosenDisaster(); as dn) { <p class="bnote dfor" role="status">Reports linked to {{ dn }}. <button type="button" class="btn small" (click)="setDisaster('')">Show all reports</button></p> }
            @if (chosenStatus(); as st) { <p class="bnote dfor" role="status">{{ st }} @if (receivedNote(); as split) { {{ split }} }<button type="button" class="btn small" (click)="clearStatus()">Show all reports</button></p> }
            @if (denied()) {
              <p class="notice warn" role="status">{{ denied() }}</p>
            } @else {
              <app-list-state [loading]="loading()" [error]="failure()" [count]="rows().length" what="incident reports" [empty]="emptyText()" (retry)="refresh()" />
            }
            @if (rows().length) {
              <!-- UI review FE-12: a wide table scrolls inside its card, so the page never scrolls sideways on a phone.
                   Test matrix E5.4: the disaster each report is linked to shows here too, not only in "List only". -->
              <!-- FI-57 (24 Dec 2026): below 60rem each report is a short card (styles.css, table.as-cards.wide). -->
              <div class="table-wrap"><table class="blist compact as-cards wide"><caption class="sr-only">Reports</caption>
                <thead><tr>@if (canBulkLink()) { <th><span class="sr-only">Tick</span></th> }<th>Reference</th><th>Type · barangay</th><th>Urgency</th><th>Disaster</th><th>Step</th><th class="r">Updated</th></tr></thead>
                <tbody>@for (x of rows(); track x.kind + x.id) {
                  <tr [class.on]="isPicked(x)" (click)="pick(x)" [appRowOpen]="route(x)">
                    @if (canBulkLink()) { <td class="tk"><ng-container [ngTemplateOutlet]="tickbox" [ngTemplateOutletContext]="{ $implicit: x }" /></td> }
                    <td data-label="Reference"><button type="button" class="rowpick" [attr.aria-pressed]="isPicked(x)" (click)="pick(x); $event.stopPropagation()"><span class="t">{{ x.ref }}</span></button></td>
                    <td data-label="Type · barangay"><span class="t2">{{ typeLabel(x.type) }}</span><span class="s">{{ x.barangay ? 'Brgy. ' + x.barangay : 'Barangay not recorded' }}@if (!hasPlace(x)) { · no location }</span></td>
                    <!-- DR-17 (24 Dec 2026): the urgency beside each report here too (the staff rating once reviewed, else as reported), as "List only" shows it. -->
                    <td class="sev" data-label="Urgency">@if (severity(x)) { <span [class]="'tag tone-' + sevTone(x)">{{ severity(x) }}</span> } @else { <span class="s">Not given</span> }</td>
                    <td class="disaster" data-label="Disaster">{{ disasterLabel(x) }}</td>
                    <td data-label="Step">@if (x.kind === 'command') { <app-incident-progress compact [phase]="x.phase" [decision]="x.decision" [app]="residentStatus(x)" /> } @else { <app-step-progress compact label="Status of this older-app report" [steps]="legacyStatuses" [states]="legacyStates(x)" doneLabel="Closed" /> }</td>
                    <td class="r" data-label="Updated"><a [routerLink]="route(x)" (click)="$event.stopPropagation()" [attr.aria-label]="'Open ' + x.ref">{{ waited(x.updated_at) }} ago</a></td>
                  </tr>
                }</tbody>
              </table></div>
            }
          </section>
        </div>
        @if (!mapped() && rows().length) { <ng-container [ngTemplateOutlet]="details" /> }
        </div>
      } @else {
      <!-- With no report the list takes the row; a short list has the report's panel under it: no blank beside or inside a card. -->
      <div class="bsplit" [class.few]="few() || (!loading() && !rows().length)">
        <section class="bcard" aria-labelledby="ir-h" [attr.aria-busy]="loading()">
          <div class="bhead"><h2 id="ir-h">Reports @if (!paged()) { <span class="bnote">{{ countText() }}</span> }</h2><ng-container [ngTemplateOutlet]="views" /><app-cursor-pager [page]="page()" [hasNext]="!!next()" [total]="matched()" [size]="pageSize" [busy]="loading()" label="Pages of incident reports" (prev)="prev()" (next)="more()" /></div>
          @if (rangeText()) { <p class="bnote" role="status">{{ rangeText() }}</p> }
          @if (filters().event_id === 'none') { <p class="notice link-how" role="note">These reports are not linked to a disaster. @if (canBulkLink()) { Tick the ones that belong to {{ linkName() }}, then link them all at once; older-app reports are linked on their own pages. } @else { To link one, open it, choose the disaster in its Disaster box, then press Save. }</p> }
            <ng-container [ngTemplateOutlet]="linkbar" />
          @if (chosenDisaster(); as dn) { <p class="bnote dfor" role="status">Reports linked to {{ dn }}. <button type="button" class="btn small" (click)="setDisaster('')">Show all reports</button></p> }
          @if (chosenStatus(); as st) { <p class="bnote dfor" role="status">{{ st }} @if (receivedNote(); as split) { {{ split }} }<button type="button" class="btn small" (click)="clearStatus()">Show all reports</button></p> }
          @if (denied()) {
            <p class="notice warn" role="status">{{ denied() }}</p>
          } @else {
            <app-list-state [loading]="loading()" [error]="failure()" [count]="rows().length" what="incident reports" [empty]="emptyText()" (retry)="refresh()" />
          }
          @if (rows().length) {
            <!-- FI-57 (24 Dec 2026): below 60rem each report is a short card (styles.css, table.as-cards.wide). -->
            <div class="scroll-x"><table class="blist as-cards wide" style="min-width: 600px"><caption class="sr-only">Reports</caption>
              <thead><tr>@if (canBulkLink()) { <th><span class="sr-only">Tick</span></th> }<th><span class="sr-only">Type</span></th><th>Report</th><th>Disaster</th><th>Step</th><th class="r">Waiting</th></tr></thead>
              <tbody>@for (x of rows(); track x.kind + x.id) {
                <tr [class.on]="isPicked(x)" (click)="pick(x)" [appRowOpen]="route(x)">
                  @if (canBulkLink()) { <td class="tk"><ng-container [ngTemplateOutlet]="tickbox" [ngTemplateOutletContext]="{ $implicit: x }" /></td> }
                  <td class="ic"><span [class]="'ico tone-' + sevTone(x)" aria-hidden="true"><app-icon [name]="icon(x)" [size]="16" /></span></td>
                  <td class="rp"><button type="button" class="rowpick" [attr.aria-pressed]="isPicked(x)" (click)="pick(x); $event.stopPropagation()"><span class="t">{{ x.title || 'Untitled' }}</span></button>
                    <span class="s"><a class="ref" [routerLink]="route(x)" (click)="$event.stopPropagation()">{{ x.ref }}</a> · {{ x.barangay || 'Barangay not recorded' }} · {{ typeLabel(x.type) }} · {{ sourceLabel(x) }}</span></td>
                  <td class="disaster" data-label="Disaster">{{ disasterLabel(x) }}</td>
                  <td class="stp" data-label="Step">@if (x.kind === 'command') { <app-incident-progress compact [phase]="x.phase" [decision]="x.decision" [app]="residentStatus(x)" /> } @else { <app-step-progress compact label="Status of this older-app report" [steps]="legacyStatuses" [states]="legacyStates(x)" doneLabel="Closed" /> }</td>
                  <td class="r" data-label="Waiting">@if (x.phase !== 'closed' && x.phase !== 'legacy_closed' && x.legacy_status !== 'Closed') { <span class="w">{{ waited(x.received_at) }}</span> }@if (severity(x)) { <span [class]="'tag tone-' + sevTone(x)">{{ severity(x) }}</span> }</td>
                </tr>
              }</tbody>
            </table></div>
          }
        </section>
        @if (loading() || rows().length) { <ng-container [ngTemplateOutlet]="details" /> }
      </div>
      }
    }

    <ng-template #details let-closes="closes">
      <aside class="bcard bpanel" aria-label="Selected report">
        @if (closes) { <button type="button" class="px" aria-label="Close the details, back to the map" title="Back to the map" (click)="backToMap()"><app-icon name="x" [size]="16" /></button> }
        @if (panel(); as v) {
          <!-- One incident panel everywhere (owner, 16 Dec 2026): the same one the Command & response queue shows. -->
          <app-incident-panel [view]="v" />
        } @else {
          <p class="bempty">Select a report to see its steps, reporter and location.</p>
        }
      </aside>
    </ng-template>

    <ng-template #views>
      <div class="seg" role="tablist" aria-label="Incident reports views">
        <button type="button" role="tab" [attr.aria-selected]="view() === 'list'" [class.on]="view() === 'list'" (click)="view.set('list')">List</button>
        <button type="button" role="tab" [attr.aria-selected]="view() === 'summary'" [class.on]="view() === 'summary'" (click)="view.set('summary')">Summary</button>
      </div>
      <!-- P3-7 (26 Dec 2026): a report sent while the page stays open comes in from here. -->
      <app-as-of [at]="view() === 'summary' ? figuresAt() : readAt()" [busy]="reading()" [label]="view() === 'summary' ? 'Refresh the summary' : 'Refresh the reports'" (again)="refresh()" />
    </ng-template>
    <!-- FI-39 (24 Dec 2026): from a disaster's "Link an incident", tick reports and link them all to it at once. -->
    <ng-template #linkbar>
      @if (canBulkLink()) {
        <div class="linkbar"><span class="bnote">{{ tickedRows().length }} ticked{{ ticked().size > tickedRows().length ? ' on this page' : '' }}</span><button type="button" class="btn primary small" [disabled]="!tickedRows().length || linking()" (click)="linkTicked()">{{ linking() ? 'Linking…' : 'Link the ticked reports to ' + linkName() }}</button></div>
      }
      @if (linkNote()) { <p class="bnote" role="status">{{ linkNote() }}</p> }
    </ng-template>
    <ng-template #tickbox let-x>
      @if (x.kind === 'command' && !x.event_id) { <input type="checkbox" [attr.aria-label]="'Tick ' + x.ref" [checked]="ticked().has(x.id)" [disabled]="linking()" (click)="$event.stopPropagation()" (change)="tick(x, $any($event.target).checked)" /> }
    </ng-template>
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    .dates { display: flex; flex-direction: column; gap: var(--s-2); }
    .linkbar { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); flex-wrap: wrap; }
    td.tk { width: var(--ctl-sm); }
    .notice.link-how { background: var(--processing-50); color: var(--processing-700); }
    .dfor { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin: 0; }
    .layout { margin-left: auto; }
    /* One tidy bar (29 Dec 2026): the view switch fell alone to a second row. Where all of it doesn't fit, the search takes the first row and the rest the second. */
    .toolbar .bsearch { flex-basis: 16rem; }
    @media (min-width: 1001px) and (max-width: 1250px), (min-width: 761px) and (max-width: 980px) { .toolbar .bsearch { flex: 1 0 100%; } }
    @media (min-width: 761px) and (max-width: 1340px) { .toolbar .frow:has(> .clear) .bsearch { flex: 1 0 100%; } }
    /* The list card's top row: the heading, then the List | Summary switch and the pager at the right end. */
    .bhead h2 { flex: 1 1 auto; }
    @media (max-width: 760px) {
      .toolbar .bsearch { flex: 1 1 100%; min-width: 0; }
      .toolbar .fp select { min-width: 0; }
      .toolbar .layout { flex: 1 1 100%; margin-left: 0; } .toolbar .layout button { flex: 1 1 0; justify-content: center; }
    }
    /* The list needs 36rem for its six columns; the map and the details take the rest, and go above it under 1300px. */
    .mapsplit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(36rem, 1fr); gap: var(--s-4); align-items: stretch; } .mapsplit.solo, .mapsplit.few { grid-template-columns: minmax(0, 1fr); }
    /* The map is as tall as the list beside it, up to the window's height, and stays in view while a longer list scrolls. */
    .mapside { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; position: sticky; top: var(--s-4); max-height: calc(100vh - 2 * var(--s-4)); }
    .mapside > .mapcard { flex: 1 1 auto; min-height: 0; } .mapside > .bpanel { position: relative; top: auto; align-self: stretch; } .bpanel > app-incident-panel { flex: 1 1 auto; }
    /* The clicked report's details over a lower map: both stand beside the row and follow the list. */
    .opened > .mapside { --map-min: 12rem; align-self: start; max-height: none; min-height: min(100%, calc(100vh - 2 * var(--s-4))); }
    /* A short list goes on top, across the page; the map and the details share the row under it, one height. */
    .mapsplit.few > .bcard { order: -1; }
    .few > .mapside { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 410px); position: static; max-height: none; } .few > .mapside > .bpanel { order: 1; }
    /* No dead space (Ella, 27 Dec 2026): with no map, the list is as tall as the details beside it and its rows scroll inside. */
    @media (min-width: 1301px) { .bsplit:not(.few) > .solo > .bcard > .table-wrap { position: relative; flex: 1 1 0px; min-height: 22rem; overflow: auto; } }
    /* On a small laptop the six columns don't fit beside the details, so those go under the list (31 Dec 2026; pick() uses the same width). */
    @media (max-width: 1300px) { .bsplit { grid-template-columns: minmax(0, 1fr); } }
    .px { position: absolute; top: var(--s-2); right: var(--s-2); width: var(--ctl-sm); height: var(--ctl-sm); display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--muted); cursor: pointer; } .px:hover { background: var(--paper); color: var(--ink); }
    @media (max-width: 1300px) { .mapsplit { grid-template-columns: minmax(0, 1fr); } .mapside, .opened > .mapside { position: static; max-height: none; min-height: 0; } }
    @media (max-width: 1100px) {
      .few > .mapside { grid-template-columns: minmax(0, 1fr); } .few > .mapside > .bpanel { order: 0; }
    }
    .blist.compact td { padding: var(--s-2); } .blist.compact .t { font-size: var(--fs-sm); white-space: nowrap; } .t2 { display: block; color: var(--ink); }
    /* On a laptop the cells stand closer, or "Updated" is cut off beside the details (31 Dec 2026). */
    @media (min-width: 1301px) and (max-width: 1400px) { .blist.compact th, .blist.compact td { padding-inline: var(--s-1); } }
    .blist.compact td.r a { color: var(--muted); font-size: var(--fs-xs); }
    .bsearch { flex: 1 1 220px; }
    .exp { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .bcard h2 .bnote { font-weight: 400; margin-left: var(--s-1); }
    .blist td.ic { width: 1%; padding-right: 0; }
    /* FI-57: as cards, the report's title leads; the type icon (its tone is in the severity tag) is left out. */
    @media (max-width: 960px) { .blist.wide td { padding: 0 var(--s-1); } .blist.wide td.ic { display: none; } .blist.wide td.rp { display: block; } .blist.wide td.r { white-space: normal; } }
    .ico { width: var(--ctl); height: var(--ctl); border-radius: var(--r-md); display: grid; place-items: center; }
    .blist a.ref { color: var(--muted); text-decoration: underline; text-decoration-color: var(--line); }
    .blist a.ref:hover { color: var(--brand-700); }
    .blist .r { white-space: nowrap; }
    .blist td.r .tag { margin-top: var(--s-1); }
    .w { display: block; color: var(--ink); font-variant-numeric: tabular-nums; }
  `,
})
export class SakunaIncidentsBoard extends LiveIncidentRegister {
  private readonly who = inject(AccessService);
  private readonly board = inject<ElementRef<HTMLElement>>(ElementRef);
  /** By the server's clock, as the Command queue's rows (26 Dec 2026): two pages never give one report two ages. */
  protected readonly waited = (iso: string | null | undefined) => waited(iso, this.serverClock.near());
  protected readonly exportOpen = signal(false);
  /**
   * Improvements (14 Dec 2026): for a report sent from the app, the status and line the resident's app shows, so staff
   * on a call hear "mine says Processing" and see it here. The incident page itself also reads a staff review's outcome.
   */
  protected residentView(x: RegisterItem) {
    return residentStatus(x) && x.phase ? residentView(x.phase, x.decision) : null;
  }
  /** How many of the Filters panel's filters are on (type, disaster, each date). */
  protected readonly panelOn = computed(() => {
    const f = this.filters();
    return [f.type, f.event_id, f.from, f.to].filter(Boolean).length;
  });
  /** "Clear all" in the Filters panel: just the panel's filters. */
  protected clearExtras() {
    this.set({ type: undefined, event_id: undefined, from: undefined, to: undefined });
  }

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

  protected readonly pickedKey = signal('');
  /** Board 3: "Map and list" or "List only" (today's list), remembered per person in this browser. */
  private readonly layoutKey = computed(() => 'incident-reports.layout.' + this.who.current().id);
  protected readonly layout = signal<'map' | 'list'>('map');
  protected setLayout(l: 'map' | 'list') {
    this.layout.set(l);
    save(this.layoutKey(), l);
  }
  protected hasPlace(x: RegisterItem) {
    return mapPoint(x.location?.lat ?? null, x.location?.lng ?? null);
  }
  protected phasePill(x: RegisterItem) {
    return 'tone-' + phaseTone(x.kind === 'command' ? x.phase : x.legacy_status);
  }
  /** The reports on this page with a place, as pins; each opens its own record (the row's own address). */
  protected readonly pins = computed<MapPin[]>(() =>
    this.rows().map((x) => ({
      id: x.kind + x.id,
      ref: x.ref,
      type: this.typeLabel(x.type),
      barangay: x.barangay,
      phase: (x.kind === 'command' ? x.phase : x.legacy_status) ?? '',
      lat: x.location?.lat ?? null,
      lng: x.location?.lng ?? null,
      updated_at: x.updated_at,
      sos: x.type === 'sos',
      link: this.route(x),
    })),
  );
  /**
   * The map is drawn when one of the reports has a place to show, and while the first ones are read. While other reports
   * are read (another filter) it stays as it was, so the page doesn't jump.
   */
  protected readonly mapped = linkedSignal<{ rows: RegisterItem[]; loading: boolean }, boolean>({
    source: () => ({ rows: this.rows(), loading: this.loading() }),
    computation: ({ rows, loading }, before) => (rows.length ? rows.some((x) => !!this.hasPlace(x)) : loading && (before?.value ?? true)),
  }).asReadonly();
  /** A list too short to stand beside the map or the report's panel without leaving a blank: they are stacked. */
  protected readonly few = computed(() => this.rows().length > 0 && this.rows().length < 5);
  /** Live run L2.9: a click on a report opened its details over the map ("Map and list"); its × gives the map back. */
  protected readonly opened = signal(false);
  /** The details stand with the map: always beside it under a short list, else once a report is clicked. */
  protected readonly detailed = computed(() => (this.few() ? true : this.opened() && !!this.picked()));
  protected readonly locatedLine = computed(() => {
    const n = this.rows().length,
      w = this.rows().filter((x) => this.hasPlace(x)).length;
    return n ? w + ' of ' + n + (n === 1 ? ' report on this page has' : ' reports on this page have') + ' a location' : '';
  });
  protected readonly picked = computed(() => this.rows().find((r) => r.kind + r.id === this.pickedKey()) ?? null);

  /** N3a2 (25 Dec 2026): after Back the details showed the first report, as if that one had been opened; until another is picked. */
  private back = '';

  constructor() {
    super();
    const left = inject(ReportLeft),
      router = inject(Router),
      was = left.was;
    left.was = null;
    if (was && inject(NavHistory).returning() && was.person === untracked(this.who.current).id) {
      this.back = was.key;
      this.opened.set(was.opened);
      // R4 (25 Dec 2026): looking into one of the ticked reports and coming back took every tick away.
      if (was.link === this.linkTarget) this.ticked.set(was.ticked);
    }
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.later);
      // The report being opened, also by the link in its row, which picks nothing.
      const to = router.currentNavigation()?.extractedUrl.toString().split(/[/?#]/) ?? [],
        x = this.rows().find((r) => to.includes(r.id)),
        key = x ? x.kind + x.id : this.pickedKey();
      left.was = key ? { person: this.who.current().id, key, opened: this.opened(), link: this.linkTarget, ticked: this.ticked() } : null;
    });
    effect(() => {
      const key = this.layoutKey();
      untracked(() => this.layout.set(load<string>(key, 'map') === 'list' ? 'list' : 'map'));
    });
    // The first row is shown in the panel, as on the board; a row that left the list is dropped, once the list is read.
    effect(() => {
      const rows = this.rows();
      if (!rows.length && this.loading()) return;
      untracked(() => {
        if (rows.some((r) => r.kind + r.id === this.pickedKey())) return;
        const first = rows.find((r) => r.kind + r.id === this.back) ?? rows[0];
        this.pickedKey.set(first ? first.kind + first.id : '');
      });
    });
  }

  /**
   * Edge case T2 (25 Dec 2026): under 1300px the panel sits below the whole list (over the map, above it), so a tap on a
   * report brings the panel into view; before, the tap seemed to do nothing. On a wide screen the page stays put, but for a
   * panel under a short list or with the map (N3r: together they are taller than a laptop's window, so the report's number or
   * "Open report" was outside it): that one comes into view once a double click (which opens the report) had its time.
   */
  protected pick(x: RegisterItem) {
    this.back = '';
    this.pickedKey.set(x.kind + x.id);
    this.opened.set(true);
    const panel = this.panelEl(),
      map = this.layout() === 'map' && this.mapped(),
      below = 1300;
    if (panel) showPanel(panel, below);
    else afterNextRender({ read: () => showPanel(this.panelEl(), below) }, { injector: this.injector });
    clearTimeout(this.later);
    if (this.few() || map) this.later = setTimeout(() => this.reveal(), 300);
  }
  /** × over the map: the button goes away with the details, so the keyboard goes back to the report they were of. */
  protected backToMap() {
    this.opened.set(false);
    afterNextRender(
      () => this.board.nativeElement.querySelector<HTMLElement>('.rowpick[aria-pressed="true"]')?.focus({ preventScroll: true }),
      { injector: this.injector },
    );
  }
  private readonly injector = inject(Injector);
  private later: ReturnType<typeof setTimeout> | undefined;
  private panelEl() {
    return this.board.nativeElement.querySelector<HTMLElement>('aside.bpanel');
  }
  private reveal() {
    const panel = this.panelEl(),
      r = panel?.getBoundingClientRect();
    if (r && (r.top < 0 || r.bottom > window.innerHeight)) panel!.scrollIntoView?.({ block: r.top < 0 ? 'start' : 'nearest' });
  }
  protected isPicked(x: RegisterItem) {
    return this.pickedKey() === x.kind + x.id;
  }
  protected icon(x: RegisterItem) {
    return TYPE_ICON[x.type] ?? 'alert';
  }
  /** The reviewed severity, else what the reporter said. */
  protected severity(x: RegisterItem) {
    return incidentSeverity(x.reviewed_severity, x.reported_urgency)?.label ?? '';
  }
  protected sevTone(x: RegisterItem) {
    return incidentSeverity(x.reviewed_severity, x.reported_urgency)?.tone ?? 'slate';
  }
  /** An older-app report's statuses as steps; Closed ticks them all. */
  protected legacyStates(x: RegisterItem) {
    const done = x.legacy_status === this.legacyStatuses[this.legacyStatuses.length - 1];
    return statusStepStates(this.legacyStatuses, x.legacy_status, done);
  }
  /** The shared incident panel for the picked report (the Command & response queue builds the same one). */
  protected readonly panel = computed<IncidentPanelView | null>(() => {
    const x = this.picked();
    if (!x) return null;
    const files = x.evidence_count ? x.evidence_count + (x.evidence_count === 1 ? ' file' : ' files') : 'None';
    const sev = this.severity(x);
    return {
      ref: x.ref,
      status: { label: this.statusLabel(x), tone: this.statusTone(x) },
      tags: sev ? [{ label: sev, tone: this.sevTone(x) }] : [],
      title: x.title || 'Untitled',
      line: [
        x.barangay ? 'Brgy. ' + x.barangay : 'Barangay not recorded',
        this.date(x.received_at),
        this.waited(x.received_at) + ' ago',
      ].join(' · '),
      phase: x.kind === 'command' ? x.phase : null,
      decision: x.decision ?? null,
      app: this.residentView(x)?.status ?? null,
      legacy: x.kind === 'legacy' ? { statuses: this.legacyStatuses, status: x.legacy_status } : null,
      facts: [
        { label: 'Reporter', value: x.reporter_name || 'Not recorded' },
        { label: 'Type', value: this.typeLabel(x.type) },
        { label: 'Source', value: this.sourceLabel(x) },
        x.evidence_count && x.kind === 'command'
          ? { label: 'Evidence', value: files + ' · View', link: this.route(x), query: { files: 1 } }
          : { label: 'Evidence', value: files },
      ],
      location: x.location?.description
        ? { text: x.location.description, unverified: x.location.mode === 'manual' || x.location.mode === 'device_approximate' }
        : null,
      primary: this.canValidate(x)
        ? { label: 'Validate report', link: ['/sakuna/command-and-response/validate', x.id] }
        : this.canCloseReviewed(x)
          ? { label: 'Close the incident', link: ['/sakuna/command-and-response/closure', x.id] }
          : null,
      open: { label: 'Open report', link: this.route(x), sr: x.ref },
    };
  });
  /** Validation is a Command & response step (Verify); the case's own validate page takes it. */
  protected canValidate(x: RegisterItem) {
    const me = this.who.current();
    return (
      x.kind === 'command' &&
      x.phase === 'received' &&
      !reviewedNoTeam(x) &&
      canOpenSub(me, 'sakuna', 'command-and-response') &&
      can(me, 'sakuna', 'Command & response', 'Verify')
    );
  }
  /** Edge cases (25 Dec 2026): a report found a duplicate or not actionable only needs closing, as the queue's panel offers it. */
  protected canCloseReviewed(x: RegisterItem) {
    const me = this.who.current();
    return reviewedNoTeam(x) && canOpenSub(me, 'sakuna', 'command-and-response') && can(me, 'sakuna', 'Command & response', 'Respond');
  }
}
