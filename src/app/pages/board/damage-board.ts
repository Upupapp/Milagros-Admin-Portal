import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import {
  DAMAGE_KINDS,
  DAMAGE_LABELS,
  DamageAggregate,
  DamageApi,
  DamageAssessment,
  DamageContext,
  DamageEvent,
  allDamageAssessments,
  allDamageEvents,
  damageError,
  damageFigures,
  familiesOf,
  NOT_SEEN,
  notSeenYet,
  unitWord,
} from '../../core/damage-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { DamageEventForm } from '../live/damage-event-form';
import { AsOf, ListState } from '../live/live-bits';
import { OfficeAssignmentHint } from '../live/office-hint';
import { InfoTip } from '../info-tip';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import {
  DamageSummary,
  PLACE_WORDS,
  Place,
  SummaryCount,
  leftOutOf,
  noAmountOf,
  noCount,
  summaryCost,
  summaryFigure,
  summaryNeeds,
  summaryPlaces,
} from './damage-summary';
import { dateTime, shownFrom } from '../../core/dates';
import { DAMAGE_STATUS } from '../../core/status';
import { DisastersApi, canManageDisasters, canReadDisasters } from '../../core/disasters-api';
import { DisasterStates, eventChoice, isEnded, openFirst, readDisasterStates } from '../../core/disaster-states';
import { aggregateFor, inScope } from '../../core/damage-scope';
import { barangayName } from '../../core/barangays';
import { num } from '../../core/money';
import { PrintSection, printSheet } from '../../core/print';
import { textHas } from '../../core/text-match';
import { TypedParts, typedWork } from '../../core/typed-work';
import { ScopeNote } from '../scope-note';
import { WhoCanNote } from '../live/who-can';

const BASE = '/sakuna/damage-and-needs';
/** How many rows of the list show before "Show all". */
const SHORT_LIST = 7;
/** The status chips, in this order (words and tones: DAMAGE_STATUS in core/status.ts). */
const STATUSES: DamageAssessment['status'][] = ['submitted', 'correction', 'validated', 'draft'];

interface Tile {
  id: string;
  name: string;
  row: DamageAssessment | null;
}

/**
 * FE-01 Sakuna › Damage & needs board (API builds). The tiles are the person's barangays (`GET /staff/damage-context`)
 * with the chosen event's assessments (`GET /staff/damage-assessments?event_id=`). Filling in, correction and validation
 * stay on their own pages, which the panel and the list open.
 *
 * Owner (17 Dec 2026): one page with two tabs under one banner. Overview is the map, the selected barangay and the list of
 * assessments (the separate registry page is gone; its address leads here). Summary (`?view=summary`) changes only what
 * is under the tabs.
 */
@Component({
  selector: 'app-damage-board',
  imports: [
    PageFrame,
    BoardTabs,
    RouterLink,
    WhoCanNote,
    Icon,
    AsOf,
    ListState,
    DamageSummary,
    DamageEventForm,
    OfficeAssignmentHint,
    InfoTip,
    ScopeNote,
  ],
  template: `
    <app-page-frame [tab]="tab" active="damage-and-needs" title="Damage & needs" [board]="true" [live]="true" icon="home" [figures]="figures()" [desc]="desc">
      <!-- Matrix G M11: the board and the Summary follow the barangay chosen at the top, and say so beside the title. -->
      <app-scope-note inBanner mode="applied" />
      <div bannerAside class="add">
        <!-- Test matrix A (23 Dec 2026): who may do both gets both, so a new disaster is never hidden behind Assessment. -->
        @if (canCapture() && events().length) { <a class="btn light" [routerLink]="[base, 'capture']" [queryParams]="eventId() ? { event: eventId() } : {}"><app-icon name="plus" [size]="16" />Assessment</a> }
        @if (canStartDisaster() && events().length) { <a class="btn light" routerLink="/sakuna/disasters" [queryParams]="{ start: 1, then: 'damage' }"><app-icon name="plus" [size]="16" />New disaster</a> }
        @else if (!canCapture() && canAddEvent() && events().length) { <button type="button" class="btn light" [attr.aria-expanded]="adding()" (click)="toggleNewDisaster()"><app-icon name="plus" [size]="16" />New disaster</button> }
      </div>
    </app-page-frame>
    <!-- One bar per page (owner, 11 Dec 2026): the two tabs are the bar; the dropdowns sit at the end of its row. -->
    <div class="viewrow">
      <app-board-tabs label="Damage views" [tabs]="views()" [selected]="view()" />
      @if (canView() && events().length) {
        @if (view() === 'summary' && aggregate()) {
          <app-as-of [at]="aggregate()!.cutoff" [busy]="busy()" label="Refresh the summary" (again)="refresh()"><app-info about="the summary"><p>Only validated reports count. Totals are what each barangay reported, so a family may be counted twice. Kinds of damage can overlap, so use the total cost as a guide.@if (noAmount(); as n) { No amount given: {{ n }}. }</p></app-info></app-as-of>
        } @else if (view() === 'board' && !unread()) {
          <!-- P3-7 (26 Dec 2026): on the Overview too, so new reports come in without leaving the page. -->
          <app-as-of [at]="readAt()" [busy]="busy()" label="Refresh the reports" (again)="refresh()" />
        }
        <div class="vfields">
          @if (view() === 'summary' && aggregate()) {
            <!-- FI-33: validated needs lead to a relief operation for this disaster, and the summary prints for the briefing. -->
            @if (canPlanRelief()) { <a class="btn small" routerLink="/sakuna/relief-and-logistics/next-round" [queryParams]="{ kind: 'disaster', event: eventId(), plan: 1 }">Plan relief for these needs</a> }
            <button type="button" class="btn small" (click)="print()"><app-icon name="print" [size]="16" />Print</button>
          }
          <label class="vfield"><span>Disaster</span><select aria-label="Disaster event" (change)="pickEvent($any($event.target).value)">@for (e of eventOptions(); track e.id) { <option [value]="e.id" [selected]="e.id === eventId()">{{ e.label }}</option> }</select></label>
          @if (view() === 'board' && tiles().length) { <app-board-tabs field="Status" label="Filter by status" [tabs]="statusChips()" [(selected)]="status" /> }
        </div>
      }
    </div>
    <!-- Matrix G N20: an address naming a disaster or a view that isn't there says what is shown instead. -->
    @if (linkNote()) { <p class="linknote" role="status">{{ linkNote() }}</p> }
    @if (adding() && canAddEvent()) { <app-damage-event-form (closed)="adding.set(false)" (added)="eventAdded($event)" /> }
    @if (canView() && !busy() && !error() && !events().length) {
      @if (!adding()) {
      <section class="bcard noevent" role="status">
        <span class="ic"><app-icon name="home" [size]="22" /></span>
        <h2>No disaster event yet</h2>
        <p class="bnote">Damage assessments are filed under a disaster event.</p>
        @if (!canAddEvent() && !canStartDisaster()) { <app-who-can tab="sakuna" item="Reports & executive" action="Manage disasters" lead="No disaster is recorded yet." verb="record one, on the Disasters page" orElse="the MDRRMO head or a Super Admin" /> }
        <!-- Connected modules (23 Dec 2026): someone who can start a disaster record does it on Disasters (with its kind
             and signal level) and comes back here with it chosen; the short form stays for the others. -->
        @if (canStartDisaster()) { <a class="btn primary" routerLink="/sakuna/disasters" [queryParams]="{ start: 1, then: 'damage' }">Start a disaster record</a> }
        @else if (canAddEvent()) { <button type="button" class="btn primary" (click)="adding.set(true)">Start a disaster record</button> }
      </section>
      }
    } @else if (canView() && view() === 'summary') {
      @if (aggregate(); as s) {
        <!-- P3-7: a refresh that failed leaves the last totals, with their time. -->
        @if (error()) { <app-list-state [error]="failure()" [count]="1" (retry)="again()" /> }
        <!-- DMG-2 (25 Dec 2026): one line however many reports, and outside the cards, whose rows have a fixed height. -->
        @if (leftOut().length) {
          <p class="linknote" role="status">Not in these totals: @for (r of leftOut(); track r.id; let last = $last) { <a [routerLink]="[base, canReview() ? 'review' : 'capture', r.id]">{{ placeOf(r) }}</a>{{ familiesOf(r) }}{{ last ? '.' : ',' }} } {{ leftOutWhy() }} {{ leftOutNext() }}</p>
        }
        @if (byPhone(); as line) { <p class="linknote" role="status">{{ line }}</p> }
        <app-damage-summary [barangays]="places()" [rows]="scopedRows()" [aggregate]="scoped(s)" />
      } @else {
        <section class="bcard"><app-list-state [loading]="busy()" [error]="error() || sumError()" [count]="0" what="totals" empty="The totals did not load." (retry)="again()" /></section>
      }
    } @else if (canView()) {
      <div class="bsplit">
        <div class="col">
          <section class="bcard rise d1" aria-labelledby="dw-h" [attr.aria-busy]="busy()">
            <div class="bhead"><div><h2 id="dw-h">Where the damage is</h2><p class="bnote">Color is families affected.</p></div>
            </div>
            <app-list-state [loading]="busy()" [error]="failure()" [count]="unread() ? 0 : tiles().length" what="reports" empty="No barangays are in your damage assignment." (retry)="again()" />
            <!-- P3-7: a barangay reads "No report" only once the reports are read, never after a failed read. -->
            @if (!unread() && tiles().length) {
              <div class="grid" role="list">
                @for (t of tiles(); track t.id) {
                  <button type="button" role="listitem" class="tile" [class]="'tile ' + shade(t)" [class.on]="t.id === pickedId()" [class.dim]="!matches(t)" [attr.aria-pressed]="t.id === pickedId()" (click)="pickedId.set(t.id)">
                    <span class="tn">{{ t.name }}</span>
                    @if (t.row; as r) {
                      <span class="tf">{{ r.data.families ?? 'Not recorded' }}</span><span class="ts"><span class="dot" [class]="'dot ' + tone(r.status)"></span>{{ label(r.status) }}</span>
                    } @else { <span class="ts none">No report</span> }
                  </button>
                }
              </div>
              <div class="legend" aria-label="Legend"><span>Families affected</span><span><i class="l1"></i>1–19</span><span><i class="l2"></i>20–49</span><span><i class="l3"></i>50–79</span><span><i class="l4"></i>80+</span><span><i class="l0"></i>No report</span></div>
            }
          </section>
        </div>
        <aside class="bcard bpanel rise d3" aria-label="Selected barangay">
          @if (picked(); as t) {
            @if (t.row; as r) {
              <div class="phead"><div><h2>{{ t.name }}</h2><p class="bnote">Version {{ r.version }}@if (r.data.method) { · {{ r.data.method }}} · {{ when(r.data.observed_at || r.updated_at) }}</p></div>
                <span [class]="'tag ' + tone(r.status)">{{ label(r.status) }}</span></div>
              @if (unseen(r)) { <p class="bempty">{{ notSeen }}. It was given by phone or radio.</p> }
              @if (r.status === 'correction' && r.correction_reason) { <p class="bempty">Returned for correction: {{ r.correction_reason }}</p> }
              <dl class="kvs big">
                <div><dt>Families affected</dt><dd>{{ r.data.families ?? 'Not recorded' }}</dd></div>
                <div><dt>People affected</dt><dd>{{ r.data.people ?? 'Not recorded' }}</dd></div>
                <div><dt>Houses totally damaged</dt><dd>{{ r.data.houses_total ?? 'Not recorded' }}</dd></div>
                <div><dt>Houses partly damaged</dt><dd>{{ r.data.houses_partial ?? 'Not recorded' }}</dd></div>
              </dl>
              @if (houses(r); as h) {
                <div class="hbar"><div class="bhead"><span class="bnote">{{ h.total + h.partial }} houses damaged</span><span class="bnote">Totally · Partly</span></div>
                  <div class="meter" aria-hidden="true"><span class="tot" [style.width.%]="h.total / (h.total + h.partial) * 100"></span><span class="par" [style.width.%]="h.partial / (h.total + h.partial) * 100"></span></div></div>
              }
              <h3 class="bsub">Needs reported</h3>
              @if (r.data.needs.length) {
                <ul class="needs">@for (n of r.data.needs; track $index) { <li><span>{{ n.description || 'Need not described' }}</span><span class="bnote">{{ n.quantity ? n.quantity + ' ' + unitWord(n.unit, n.quantity) : 'Not recorded' }}</span></li> }</ul>
              } @else { <p class="bnote">No needs reported.</p> }
              <p class="bnote">{{ r.data.evidence_ids.length ? r.data.evidence_ids.length + ' original file' + (r.data.evidence_ids.length === 1 ? '' : 's') + ' attached' : 'No original files attached.' }}</p>
              <div class="bfoot pair">
                @if (r.status === 'submitted' && canReview()) {
                  <a class="btn primary" [routerLink]="[base, 'review', r.id]">Review<app-icon name="arrow" [size]="16" /></a>
                } @else if (r.status === 'submitted') {
                  <app-who-can step="damage-report" [record]="r.id" [version]="r.status" lead="Waiting to be checked." verb="check it" orElse="the municipal damage reviewer or the MDRRMO head" />
                }
                <a class="btn" [routerLink]="[base, 'capture', r.id]">Open</a>
              </div>
            } @else {
              <h2>{{ t.name }}</h2>
              <p class="bempty">No report yet. Check that the barangay is safe and not just out of signal.</p>
              <!-- Beside a tall map this card stood almost empty: it names the other barangays still to hear from, each a press away. -->
              @if (silent().length) {
                <h3 class="bsub">Also no report yet · {{ silent().length }}</h3>
                <ul class="silent" aria-label="Other barangays with no report yet" [attr.tabindex]="canCapture() ? null : 0">
                  @for (s of silent(); track s.id) {
                    <li>@if (canCapture()) { <a [routerLink]="[base, 'capture']" [queryParams]="eventId() ? { barangay: s.id, event: eventId() } : { barangay: s.id }"><app-icon name="plus" [size]="14" /><span class="sr-only">Assessment for </span>{{ s.name }}</a> } @else { {{ s.name }} }</li>
                  }
                </ul>
              }
              @if (canCapture()) { <div class="bfoot"><a class="btn primary" [routerLink]="[base, 'capture']" [queryParams]="eventId() ? { barangay: t.id, event: eventId() } : { barangay: t.id }"><app-icon name="plus" [size]="16" />Assessment<span class="sr-only"> for {{ t.name }}</span></a></div> }
            }
          } @else {
            <p class="bempty">{{ !unread() ? 'Select a barangay to see its report.' : busy() ? 'Reading the reports…' : 'The reports couldn’t be read yet.' }}</p>
          }
        </aside>
      </div>
      @if (!unread()) {
        <section class="bcard rise d3" aria-labelledby="dl-h">
          <div class="bhead"><h2 id="dl-h">Assessments</h2>
            @if (scopedRows().length) { <div class="bsearch find"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search barangay" aria-label="Search barangay" [value]="query()" (input)="query.set($any($event.target).value)" /></div> }
          </div>
          @if (listed().length) {
            <table class="list">
              <caption><span class="sr-only">Assessments, the ones waiting for review first</span></caption>
              <thead><tr><th scope="col">Barangay</th><th scope="col">Families</th><th scope="col">People</th><th scope="col">Houses damaged</th><th scope="col">Updated</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
              <tbody>
                @for (r of shortList(); track r.id) {
                  <tr [class.hot]="r.status === 'submitted'">
                    <th scope="row">{{ r.barangay }}</th><td class="f">{{ r.data.families ?? '–' }}<span class="w"> families</span></td><td class="x">{{ r.data.people ?? '–' }}</td><td class="x">{{ houseCount(r) }}</td><td class="x">{{ when(r.updated_at) }}</td>
                    <td class="st"><span [class]="'tag ' + tone(r.status)">{{ label(r.status) }}</span>@if (unseen(r)) { <small class="bnote unseen">{{ notSeen }}</small> }</td>
                    <td class="go">@if (r.status === 'submitted' && canReview()) { <a class="btn small primary" [routerLink]="[base, 'review', r.id]" [attr.aria-label]="'Review ' + r.barangay">Review</a> } @else { <a class="btn small" [routerLink]="[base, 'capture', r.id]" [attr.aria-label]="'Open ' + r.barangay">Open</a> }</td>
                  </tr>
                }
              </tbody>
            </table>
            @if (listed().length > shortList().length) { <button type="button" class="btn small all" (click)="showAll.set(true)">Show all {{ listed().length }}</button> }
          } @else if (scopedRows().length) {
            <p class="bempty" role="status">No assessment matches.</p>
          } @else if (rows().length) {
            <p class="bempty" role="status">No report from {{ scopeName() }} for this disaster yet.</p>
          } @else {
            <p class="bempty" role="status">No assessments for this disaster yet.</p><app-office-assignment-hint domain="damage" />
          }
        </section>
      }
    } @else {
      <p class="bempty">This page needs Damage &amp; needs access. Ask an administrator for it.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .noevent { align-items: center; text-align: center; gap: var(--s-2); padding: var(--s-8) var(--s-4); }
    .noevent .ic { display: grid; place-items: center; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: var(--r-pill); background: var(--brand-50); color: var(--brand-700); }
    .noevent .btn { margin-top: var(--s-2); }
    .col { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
    .bhead p { margin-top: var(--s-0); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: var(--s-2); }
    .tile { min-height: 76px; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--white); color: var(--ink); text-align: left; cursor: pointer;
      display: flex; flex-direction: column; gap: var(--s-0); font: inherit; transition: opacity .15s ease, box-shadow .15s ease; }
    .tile.s0 { border-style: dashed; background: var(--paper); color: var(--muted); }
    .tile.s1 { background: var(--brand-100); border-color: var(--brand-100); } .tile.s2 { background: var(--brand-200); border-color: var(--brand-200); }
    .tile.s3 { background: var(--brand-300); border-color: var(--brand-300); } .tile.s4 { background: var(--brand); border-color: var(--brand); color: var(--white); }
    .tile.sx { background: var(--brand-50); border-color: var(--brand-100); }
    .tile.on { box-shadow: 0 0 0 3px var(--brand-900); }
    .tile.dim { opacity: .35; }
    .tn { font-size: var(--fs-xs); font-weight: 500; overflow-wrap: anywhere; }
    .tf { font-size: var(--fs-xl); font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .ts { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-2xs); } .ts.none { color: var(--muted); }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; border: 1px solid var(--white); }
    .dot.tone-blue { background: var(--processing); } .dot.tone-gold { background: var(--gold); } .dot.tone-green { background: var(--green); } .dot.tone-slate { background: var(--slate); }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-4); font-size: var(--fs-xs); color: var(--muted); }
    .legend span { display: inline-flex; align-items: center; gap: var(--s-1); }
    .legend i { width: 12px; height: 12px; border-radius: var(--r-sm); display: inline-block; }
    .legend .l1 { background: var(--brand-100); } .legend .l2 { background: var(--brand-200); } .legend .l3 { background: var(--brand-300); } .legend .l4 { background: var(--brand); } .legend .l0 { border: 1px dashed var(--muted); }
    .linknote { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); font-size: var(--fs-sm); }
    app-page-frame { --btext: 13rem; } .add { margin-left: auto; display: flex; flex-wrap: wrap; gap: var(--s-2); } .add .btn { font-weight: 600; }
    /* The map and the barangay's panel end level, so no empty space is left under the shorter one. */
    .bsplit { align-items: stretch; } .col > .bcard { flex: 1; } .bpanel { position: static; align-self: stretch; } .bpanel .bfoot { margin-top: auto; }
    .silent { flex: 1 1 0; min-height: 10rem; overflow-y: auto; scrollbar-width: thin; margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); align-content: start; gap: 0 var(--s-4); font-size: var(--fs-sm); }
    @media (min-width: 701px) and (max-width: 1100px) { .silent { flex: none; } }
    /* Beside the list the names share the height that is left, up to a roomy row (31 Dec 2026). */ @media (min-width: 1101px) { .silent { grid-auto-rows: minmax(var(--ctl-sm), var(--ctl-xl)); } } .silent li { position: relative; display: grid; } .silent a { display: flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); color: var(--brand-700); text-decoration: none; } .silent a:hover { text-decoration: underline; } .silent app-icon { flex: none; }
    .find { flex: 0 1 16rem; } .find input { min-height: var(--ctl); }
    .list { width: 100%; border-collapse: collapse; } .list th, .list td { padding: var(--s-2) var(--s-3); text-align: left; font-size: var(--fs-md); color: var(--text); font-variant-numeric: tabular-nums; }
    .list thead th { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); } .list tbody th { font-weight: 600; color: var(--ink); } .list tbody tr > * { border-top: 1px solid var(--line); }
    .list .hot { background: var(--brand-50); } .list .go { width: 1%; } .list .go .btn { min-width: 5.5rem; justify-content: center; } .list .w { display: none; } .all { align-self: center; }
    .list .unseen { display: block; margin-top: var(--s-1); }
    .phead { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-2); }
    .kvs.big dd { font-size: var(--fs-xl); font-weight: 600; }
    .hbar { display: flex; flex-direction: column; gap: var(--s-1); }
    .meter { display: flex; height: 10px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .meter .tot { background: var(--brand-900); } .meter .par { background: var(--brand-300); }
    .needs { list-style: none; margin: 0; padding: 0; } .needs li { display: flex; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    @media (max-width: 480px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 700px) {
      .add:has(.btn) { flex: 1 1 100%; } .add .btn { width: 100%; justify-content: center; } .find { flex: 1 1 9rem; }
      .list, .list tbody { display: block; } .list thead, .list .x { display: none; } .list .w { display: inline; }
      .list tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--s-1) var(--s-3); padding: var(--s-3); border-top: 1px solid var(--line); } .list tbody tr > * { padding: 0; border: 0; width: auto; }
      .list .f { grid-area: 2 / 1; color: var(--slate); } .list .st { grid-area: 1 / 2; justify-self: end; } .list .go { grid-area: 2 / 2; width: auto; }
    }
  `,
  providers: [TypedParts],
})
export class DamageBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(DamageApi);
  private readonly disasters = inject(DisastersApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly when = dateTime;
  protected readonly unitWord = unitWord;

  protected readonly canView = computed(
    () => canOpenSub(this.access.current(), 'sakuna', 'damage-and-needs') && can(this.access.current(), 'sakuna', 'Damage & needs', 'View'),
  );
  private permission(action: string) {
    return this.canView() && can(this.access.current(), 'sakuna', 'Damage & needs', action);
  }
  private readonly municipal = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  protected readonly canCapture = computed(() => this.permission('Edit assessment'));
  protected readonly canReview = computed(() => this.municipal() && this.permission('Validate assessment'));
  protected readonly canSummary = computed(() => this.municipal() && this.permission('Consolidate assessments'));
  protected readonly canAddEvent = this.canSummary;
  protected readonly canStartDisaster = computed(() => canManageDisasters(this.access.current()));
  /** FI-33: someone who can start a relief operation is offered one for this disaster's needs. */
  protected readonly canPlanRelief = computed(() => {
    const p = this.access.current();
    return canOpenSub(p, 'sakuna', 'relief-and-logistics') && can(p, 'sakuna', 'Relief & logistics', 'Manage relief catalogue');
  });

  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('view'))));
  /** Sakuna review (23 Dec 2026): a disaster page's Damage & needs tab opens on that disaster (`?event=`). */
  private readonly askedEvent = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('event') ?? '')));
  /** The open tab; a person who may not consolidate always gets the Overview. */
  protected readonly view = computed(() => (this.asked() === 'summary' && this.canSummary() ? 'summary' : 'board'));
  protected readonly context = signal<DamageContext | null>(null);
  protected readonly events = signal<DamageEvent[]>([]);
  /** Each disaster's state (matrix G): the ones still going on first, the ended ones last and marked "(ended)". */
  protected readonly states = signal<DisasterStates>(new Map());
  protected readonly eventOptions = computed(() =>
    openFirst(this.events(), this.states()).map((e) => ({ ...e, label: eventChoice(e, this.states()) })),
  );
  protected readonly eventId = signal('');
  /** The address named a disaster that isn't in the list: said above the board (N20). */
  private readonly eventGone = signal(false);
  /** The barangay chosen at the top ('ALL': every barangay the person has). */
  private readonly scope = computed(() => this.access.scopeFilter?.() ?? 'ALL');
  protected readonly scopeName = computed(() => barangayName(this.scope()));
  /** Matrix G M11: the reports and barangays of the barangay chosen at the top. */
  protected readonly scopedRows = computed(() => this.rows().filter((r) => inScope(r.barangay, this.scope())));
  protected readonly places = computed(() => (this.context()?.barangays ?? []).filter((b) => inScope(b.name, this.scope())));
  /** The Summary's totals for those barangays; the whole town's as the server gives them when every barangay is shown. */
  protected scoped(agg: DamageAggregate) {
    return this.scope() === 'ALL' ? agg : aggregateFor(agg, this.rows(), (r) => inScope(r.barangay, this.scope()));
  }
  protected readonly linkNote = computed(() => {
    const asked = this.asked();
    const view =
      asked && asked !== 'summary' && asked !== 'board'
        ? 'There is no such view of Damage & needs, so the Overview is shown.'
        : asked === 'summary' && !this.canSummary() && this.canView()
          ? 'The Summary is for staff who put the reports together, so the Overview is shown.'
          : '';
    const event =
      this.eventGone() && this.event() ? 'The disaster in the link isn’t in the list, so ' + this.event()!.name + ' is shown.' : '';
    return [event, view].filter(Boolean).join(' ');
  });
  protected readonly rows = signal<DamageAssessment[]>([]);
  /** The disaster whose reports are in `rows`, and when they were read ('' before the first answer). */
  private readonly readFor = signal('');
  protected readonly readAt = signal('');
  /**
   * P3-7 (26 Dec 2026): the chosen disaster's reports aren't read (yet). Its figures are then "–" and no barangay reads
   * "No report": before, a refresh without a signal said 0 families and 0 houses.
   */
  protected readonly unread = computed(() => !this.eventId() || this.readFor() !== this.eventId());
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** Why the last read failed and, when older figures are still shown, from when those are. */
  protected readonly failure = computed(() => {
    const at = this.unread() ? '' : this.view() === 'summary' ? this.aggregate()?.cutoff : this.readAt();
    return this.error() && this.error() + shownFrom(at);
  });
  /**
   * FI-19 (24 Dec 2026): a figure's link opens the list it counts: `?status=validated` starts on that status, and
   * `?barangay=` (an id or a name, from Affected people) starts the panel on that barangay.
   */
  private readonly askedQuery = inject(ActivatedRoute).snapshot?.queryParamMap;
  private readonly askedBarangay = (this.askedQuery?.get('barangay') ?? '').trim().toLowerCase();
  protected readonly status = signal<string>(
    (STATUSES as string[]).includes(this.askedQuery?.get('status') ?? '') ? this.askedQuery!.get('status')! : 'all',
  );
  protected readonly pickedId = signal('');
  protected readonly query = signal('');
  protected readonly showAll = signal(false);
  protected readonly adding = signal(false);
  private readonly newDisaster = viewChild(DamageEventForm);
  private readonly parts = inject(TypedParts);
  /** A disaster typed in its card and not started asks before the page is left (25 Dec 2026). */
  readonly typed = typedWork({
    read: () => ({ disaster: this.parts.read() }),
    ask: 'The new disaster isn’t started yet. Leave this page and discard what you typed?',
  });
  protected toggleNewDisaster() {
    const form = this.newDisaster();
    if (form) form.cancel();
    else this.adding.set(!this.adding());
  }
  readonly aggregate = signal<DamageAggregate | null>(null);
  protected readonly sumError = signal('');
  private epoch = 0;

  protected readonly event = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);
  protected readonly tiles = computed<Tile[]>(() => {
    const by = new Map(this.scopedRows().map((r) => [r.barangay_id, r]));
    return this.places().map((b) => ({ id: b.id, name: b.name, row: by.get(b.id) ?? null }));
  });
  protected readonly picked = computed(() => (this.unread() ? null : (this.tiles().find((t) => t.id === this.pickedId()) ?? null)));
  /** The other barangays nobody has reported on, named beside the one that is open. */
  protected readonly silent = computed(() => this.tiles().filter((t) => !t.row && t.id !== this.pickedId()));
  protected readonly waiting = computed(() =>
    this.scopedRows()
      .filter((r) => r.status === 'submitted')
      .sort((a, b) => (b.data.families ?? -1) - (a.data.families ?? -1)),
  );
  protected readonly views = computed<BoardTab[]>(() => [
    { label: 'Overview', link: BASE, value: 'board', count: this.waiting().length || null },
    ...(this.canSummary() ? [{ label: 'Summary', link: BASE, query: { view: 'summary' }, value: 'summary' }] : []),
  ]);
  protected readonly statusChips = computed<BoardTab[]>(() => {
    const count = (rows: DamageAssessment[]) => (this.unread() ? null : rows.length);
    return [
      { label: 'All reports', value: 'all', count: count(this.scopedRows()) },
      ...STATUSES.map((s) => ({
        label: DAMAGE_STATUS[s].label,
        value: s,
        count: count(this.scopedRows().filter((r) => r.status === s)),
      })),
    ];
  });
  /** The list: waiting for review first, then to correct, drafts and validated; the most families first in each. */
  protected readonly listed = computed(() => {
    const order = ['submitted', 'correction', 'draft', 'validated'];
    return this.scopedRows()
      .filter((r) => (this.status() === 'all' || r.status === this.status()) && textHas(r.barangay, this.query()))
      .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (b.data.families ?? -1) - (a.data.families ?? -1));
  });
  protected readonly shortList = computed(() => (this.showAll() ? this.listed() : this.listed().slice(0, SHORT_LIST)));
  /** No figures until there is an event to count for, and "–" while its reports aren't read. */
  protected readonly figures = computed<BannerFigure[]>(() => {
    if (!this.events().length) return [];
    const figures = damageFigures(this.scopedRows());
    return this.unread() ? figures.map((f) => ({ ...f, value: '–' })) : figures;
  });
  protected readonly desc = 'Barangay damage and needs reports.';

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // Summary: the totals of the chosen event, once its reports are in.
    effect(() => {
      const ready = this.view() === 'summary' && !!this.eventId() && !this.busy() && !this.error() && !this.sumError();
      if (ready && !this.aggregate()) untracked(() => void this.loadAggregate());
    });
    // The panel starts on the largest report waiting for review, else the first barangay with a report.
    effect(() => {
      const tiles = this.tiles(),
        waiting = this.waiting();
      // The barangays arrive before their reports: wait for both, or the panel opens on a barangay with nothing in it.
      if (this.busy() || this.unread()) return;
      untracked(() => {
        if (tiles.some((t) => t.id === this.pickedId())) return;
        const b = this.askedBarangay,
          asked = b ? tiles.find((t) => t.id.toLowerCase() === b || t.name.toLowerCase() === b) : undefined;
        this.pickedId.set(asked?.id ?? waiting[0]?.barangay_id ?? tiles.find((t) => t.row)?.id ?? tiles[0]?.id ?? '');
      });
    });
  }

  protected eventAdded(e: DamageEvent) {
    this.adding.set(false);
    this.events.update((all) => (all.some((x) => x.id === e.id) ? all : [...all, e]));
    void this.pickEvent(e.id);
  }

  async load() {
    const epoch = ++this.epoch,
      keep = this.eventId() || this.askedEvent() || '';
    this.context.set(null);
    this.events.set([]);
    this.rows.set([]);
    this.readFor.set('');
    this.aggregate.set(null);
    this.sumError.set('');
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    try {
      const [context, events, states] = await Promise.all([
        this.api.context(),
        allDamageEvents(this.api),
        readDisasterStates(this.disasters, canReadDisasters(this.access.current())),
      ]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.events.set(events);
      this.states.set(states);
      // With none named (or one that isn't there, which is then said), the first disaster still going on.
      const open = openFirst(events, states),
        first = open.find((e) => !isEnded(states, e)) ?? open[0];
      this.eventGone.set(!!keep && !events.some((e) => e.id === keep));
      this.eventId.set(events.some((e) => e.id === keep) ? keep : (first?.id ?? ''));
      const event = this.eventId();
      if (!event) return;
      const rows = await allDamageAssessments(this.api, event);
      if (epoch === this.epoch) this.show(event, rows);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private show(event: string, rows: DamageAssessment[]) {
    this.rows.set(rows);
    this.readFor.set(event);
    this.readAt.set(new Date().toISOString());
  }

  async pickEvent(id: string) {
    this.eventId.set(id);
    this.eventGone.set(false);
    this.pickedId.set('');
    this.showAll.set(false);
    // Matrix G O13: the address keeps the chosen disaster, so a reload or a shared link opens on it.
    void this.router
      .navigate([], { relativeTo: this.route, queryParams: { event: id || null }, queryParamsHandling: 'merge', replaceUrl: true })
      .catch(() => undefined);
    await this.refresh();
  }

  /** Try again: the chosen disaster's reports, or the whole page when not even the list of disasters could be read. */
  protected again() {
    void (this.eventId() && this.events().length ? this.refresh() : this.load());
  }

  /**
   * The chosen disaster's reports again, with its totals when they are shown. P3-7: the last ones stay until both are in,
   * also when the read fails (the page then says from when they are). Another disaster's go at once.
   */
  async refresh() {
    const epoch = ++this.epoch,
      event = this.eventId();
    if (this.unread()) {
      this.rows.set([]);
      this.aggregate.set(null);
    }
    this.sumError.set('');
    this.error.set('');
    this.busy.set(true);
    try {
      const [rows, sum] = await Promise.all([
        allDamageAssessments(this.api, event),
        this.view() === 'summary' && this.aggregate() ? this.api.aggregate(event) : null,
      ]);
      if (epoch !== this.epoch) return;
      this.show(event, rows);
      // Read here only when they were on the screen; else the Summary asks for them when it opens.
      this.aggregate.set(sum);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private async loadAggregate() {
    const event = this.eventId(),
      epoch = this.epoch;
    const current = () => epoch === this.epoch && event === this.eventId();
    this.busy.set(true);
    try {
      const sum = await this.api.aggregate(event);
      if (!current()) return;
      this.aggregate.set(sum);
    } catch (e) {
      if (current()) this.sumError.set(damageError(e));
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  /** DMG-2 (25 Dec 2026): the validated reports the totals leave out, named with why and what to do. */
  protected readonly leftOut = computed(() => {
    const agg = this.aggregate();
    return agg ? leftOutOf(this.scopedRows(), agg) : [];
  });
  protected readonly familiesOf = familiesOf;
  protected readonly notSeen = NOT_SEEN;
  protected unseen(r: DamageAssessment) {
    return notSeenYet(r.data);
  }
  /** S14 (26 Dec 2026): the counted reports that came by phone or radio and that nobody has seen on site yet. */
  protected readonly byPhone = computed(() => {
    const counted = new Set((this.aggregate()?.sources ?? []).map((s) => s.id)),
      rows = this.scopedRows().filter((r) => counted.has(r.id) && this.unseen(r)),
      one = rows.length === 1;
    if (!rows.length) return '';
    const names = rows.map((r) => this.placeOf(r)).join(', ');
    return `${names}: ${one ? 'this report was' : 'these reports were'} given by phone or radio and ${one ? 'is' : 'are'} not seen on site yet. The totals count ${one ? 'it' : 'them'}.`;
  });
  protected placeOf(r: DamageAssessment) {
    return barangayName(r.barangay);
  }
  protected readonly leftOutWhy = computed(() =>
    this.leftOut().length === 1
      ? 'The record of a family chosen in the report changed after it was validated, or one of the report’s files can’t be opened.'
      : 'In each report, the record of a chosen family changed after it was validated, or a file can’t be opened.',
  );
  protected readonly leftOutNext = computed(() => {
    const one = this.leftOut().length === 1,
      it = one ? 'it' : 'them';
    // The server takes no change to the reports of a completed disaster.
    const next = isEnded(this.states(), this.event() ?? this.eventId())
      ? ''
      : this.canReview()
        ? `Open ${one ? 'the report' : 'each report'} and return it for correction, so it can be checked and validated again. `
        : `Someone who validates damage reports can return ${it} for correction. `;
    return `${next}The green figures at the top and the SitRep still count ${it}.`;
  });

  /** FI-33: the Summary on paper for the briefing: the totals, each barangay's report, then the needs totalled by unit. */
  protected print() {
    const agg = this.aggregate();
    if (!agg) return;
    const s = this.scoped(agg),
      rows = this.scopedRows(),
      places = summaryPlaces(this.places(), rows, s);
    printSheet({
      title: 'Damage & needs summary: ' + (this.event()?.name ?? 'Disaster'),
      lines: [
        'As of ' + this.when(agg.cutoff),
        ...(this.scope() === 'ALL' ? [] : [this.scopeName() + ' only']),
        this.countedLine(places, rows),
        ...(this.byPhone() ? [this.byPhone()] : []),
        ...(this.leftOut().length ? [this.leftOutLine()] : []),
      ],
      heads: [],
      rows: [],
      empty: '',
      by: this.access.current().role,
      sections: [
        this.totalsPart(s),
        {
          title: 'Reports',
          heads: ['Barangay', 'Report', 'Families affected'],
          rows: places.map((p) => [p.name, PLACE_WORDS[p.state], p.families ?? p.say]),
          empty: 'No barangay in this list.',
        },
        {
          title: 'Needs',
          heads: ['Need', 'Total', 'Unit', 'Barangays', 'Handed out by'],
          rows: summaryNeeds(rows, s).map((n) => [
            n.what,
            n.total,
            n.unit,
            n.parts.map((p) => p.barangay + ' ' + (p.quantity ?? '–')).join(', '),
            n.office || '–',
          ]),
          empty: 'No needs reported.',
        },
      ],
    });
  }

  /** DMG-7 (25 Dec 2026): the Mayor and the province read this sheet, so it says which barangays its totals don't have yet. */
  private countedLine(places: Place[], rows: DamageAssessment[]) {
    const part = (status: DamageAssessment['status'], words: string) => {
      const mine = rows.filter((r) => r.status === status),
        // A draft was never sent, so its count isn't given.
        families = status === 'draft' ? 0 : mine.reduce((sum, r) => sum + (r.data.families ?? 0), 0);
      return mine.length ? `${mine.length} ${words}${families ? ` (${num(families)} ${families === 1 ? 'family' : 'families'})` : ''}` : '';
    };
    const none = places.filter((p) => p.state === 'none').length,
      out = [
        part('submitted', 'waiting for review'),
        part('correction', 'returned for correction'),
        part('draft', 'still in draft'),
        none ? `${none} with no report` : '',
      ].filter(Boolean),
      counted = places.filter((p) => p.state === 'validated').length,
      share = `${counted} of ${places.length} ${places.length === 1 ? 'barangay' : 'barangays'}`;
    return `Only validated reports are counted in the totals: ${share}.` + (out.length ? ` Not counted yet: ${out.join(', ')}.` : '');
  }
  /** Each total with the counted reports that gave no figure for it. */
  private totalsPart(s: DamageAggregate): PrintSection {
    const count = (label: string, key: SummaryCount) => {
      const { value, unknown } = summaryFigure(s, key);
      return [label, value ?? 'Not recorded', unknown ? noCount(unknown) : '–'];
    };
    return {
      title: 'Totals',
      lines: [
        'Totals are what each barangay reported, so a family may be counted twice. Kinds of damage can overlap, so use the total cost as a guide.',
      ],
      heads: ['Figure', 'Total', 'Not in the total'],
      rows: [
        count('Families affected', 'families'),
        count('People affected', 'people'),
        count('Houses totally damaged', 'houses_total'),
        count('Houses partly damaged', 'houses_partial'),
        ['Damage cost', summaryCost(s) || 'Not recorded', this.noAmount() ? 'Reports without an amount: ' + this.noAmount() : '–'],
      ],
      empty: 'No totals.',
    };
  }

  /** The validated reports left out, on paper, where nothing can be pressed. */
  private leftOutLine() {
    const out = this.leftOut(),
      names = out.map((r) => this.placeOf(r) + familiesOf(r)).join(', ');
    return `Not in the totals: ${names}. ${this.leftOutWhy()} The SitRep still counts ${out.length === 1 ? 'it' : 'them'}.`;
  }

  /** "Housing 2, Livelihood 1": counted reports with damage of a kind but no amount for it (in the "i" and on paper). */
  protected readonly noAmount = computed(() => {
    const agg = this.aggregate();
    if (!agg) return '';
    return DAMAGE_KINDS.map((kind) => ({ kind, reports: noAmountOf(this.scopedRows(), agg, kind) }))
      .filter((k) => k.reports)
      .map((k) => DAMAGE_LABELS[k.kind] + ' ' + k.reports)
      .join(', ');
  });
  protected houseCount(r: DamageAssessment) {
    const { houses_total: a, houses_partial: b } = r.data;
    return a === null && b === null ? '–' : (a ?? 0) + (b ?? 0);
  }

  protected matches(t: Tile) {
    const s = this.status();
    return s === 'all' ? true : t.row?.status === s;
  }
  protected shade(t: Tile) {
    if (!t.row) return 's0';
    const f = t.row.data.families;
    if (f === null || f <= 0) return 'sx';
    return f < 20 ? 's1' : f < 50 ? 's2' : f < 80 ? 's3' : 's4';
  }
  protected houses(r: DamageAssessment) {
    const total = r.data.houses_total ?? 0,
      partial = r.data.houses_partial ?? 0;
    return total + partial > 0 ? { total, partial } : null;
  }
  protected label(s: DamageAssessment['status']) {
    return DAMAGE_STATUS[s]?.label ?? s;
  }
  protected tone(s: DamageAssessment['status']) {
    return 'tone-' + (DAMAGE_STATUS[s]?.tone ?? 'slate');
  }
}
