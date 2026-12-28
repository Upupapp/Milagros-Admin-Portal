import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AccessService, can, canOpenSub } from '../../core/access';
import { checkInStart } from '../../core/check-in-access';
import { keepInAddress } from '../../core/address-filters';
import { ApiError, describeError } from '../../core/api-client';
import { CentreProfilesApi, ManagedCentre, normalizedReportedServices } from '../../core/centre-profiles-api';
import {
  CentreReadinessApi,
  RTotals,
  RView,
  approvalCounts,
  factsInForce,
  sentByThisPerson,
  sentChanged,
} from '../../core/centre-readiness-api';
import { CENTRE_STOPS, centreStop, readinessReasonLabel, shutReasons } from '../../core/centre-readiness-copy';
import { tabByKey } from '../../core/nav';
import { printSheet } from '../../core/print';
import { Icon } from '../../core/ui';
import { AsOf, ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTabs } from './board-kit';
import { SAKUNA_BOARD_STYLES, groupChips } from './sakuna-chips';
import { num } from '../../core/money';
import { BarangayChips, BarangayFilter, BarangayFilterState, BarangayOption } from './barangay-filter';
import { toneOf } from '../../core/status';
import { CentreConfigurationApi, setupParts } from '../../core/centre-configuration-api';
import { load as loadPref, save as savePref } from '../../core/persist';
import { dayTime, oldest, shownFrom } from '../../core/dates';
import { isRefused, notTheirs } from '../../core/refused-read';
import { CentresMap, MapCentre } from './centres-map';

/** The server's centre statuses, in the order the filter shows them. */
const STATUSES = ['Open', 'Standby', 'Full', 'Closed'] as const;
/** At most this many centre readiness records are read for the occupancy (one call each). */
const MAX_COUNTS = 40;
/**
 * FI-50 (24 Dec 2026): the board also filters on whether a center can take people now, from each center's readiness
 * record. `in-use` is the Overview's "Centers in use" (FI-19). Kept in the URL as `?status=`, like the statuses.
 */
export const READY_FILTERS = [
  ['can-take', 'Can take people now'],
  ['in-use', 'With people inside'],
  ['lapsed', 'Approval lapsed'],
  ['not-set-up', 'Not set up'],
] as const;
type ReadyFilter = (typeof READY_FILTERS)[number][0];
const isReadyFilter = (v: string): v is ReadyFilter => READY_FILTERS.some(([k]) => k === v);
/**
 * Where a center's readiness stands: approved and in force, approved with check-in stopped for now (EC-4: someone inside
 * needs help their room can't give), an approval that no longer holds, sent, or never approved.
 */
export type Ready = 'now' | 'stopped' | 'lapsed' | 'waiting' | 'not-set-up';
/** The server's reasons an approval no longer holds (centre-readiness/service.ts). */
const LAPSED = ['APPROVED_MATERIAL_CHANGED', 'OPENING_GENERATION_CHANGED', 'CANONICAL_COUNTER_RECONCILIATION_REQUIRED'];
/**
 * A center's readiness from its record. An approved one whose record lists reasons other than "private details not
 * shown" has lapsed (its setup, count or evidence changed); one approved before (an opening count is on record) and not
 * approved now is being approved again, so it is lapsed too. 28 Dec 2026: with a newer server the last approval stays in force
 * while the next one waits, and the center goes on taking people; an approved one that has ended says so to everyone.
 */
export function readinessNow(v: Pick<RView, 'declaration' | 'counter' | 'in_force'> & { applicability?: RView['applicability'] }): Ready {
  const d = v.declaration,
    reasons = shutReasons(v);
  if (approvalCounts(v)) {
    if (centreStop(v)) return 'stopped';
    return reasons.some((r) => LAPSED.includes(r)) || (v.applicability?.available === false && reasons.length) ? 'lapsed' : 'now';
  }
  if (v.counter || v.in_force || d?.state === 'approved' || d?.decision?.kind === 'approved') return 'lapsed';
  return d?.state === 'submitted' ? 'waiting' : 'not-set-up';
}
/**
 * EC-2 (25 Dec 2026): who is inside and held, from the list or, when the list can't be read, the count saved with the last
 * check-in or check-out, as the center's own page shows it. After a new phone number in the profile the card read "Not
 * counted · No one checked in on record", and the center left "With people inside", with 60 people inside.
 */
function countsOf(v: RView | null): RTotals | null {
  return v?.basis?.counts ?? v?.counter?.counts ?? null;
}
type ReadinessRecord = Pick<RView, 'declaration' | 'counter' | 'in_force'> & {
  actor?: RView['actor'];
  applicability?: RView['applicability'];
  basis?: RView['basis'];
  capabilities?: RView['capabilities'];
  submission_current?: RView['submission_current'];
};
/**
 * R13 (24 Dec 2026): why a lapsed approval no longer holds, in the readiness page's own words (`readinessReasonLabel`),
 * cut to its first sentence for a card; '' when the record gives no reason this person can read. EC-4: or what stops
 * check-in for now.
 */
export function lapseReason(v: ReadinessRecord): string {
  const stop = centreStop(v);
  if (stop) return CENTRE_STOPS[stop];
  if (readinessNow(v) !== 'lapsed') return '';
  // EC-3 (25 Dec 2026): "Waiting for the MDRRMO decision" was said of a center the MDRRMO can't approve as it was sent.
  if (sentChanged(v)) return 'The center changed after it was sent, so it has to be sent again.';
  const reasons = shutReasons(v),
    code = reasons.find((r) => LAPSED.includes(r)) ?? reasons[0];
  if (!code) return '';
  const label = readinessReasonLabel(code, v.declaration?.state),
    first = label.split(/(?<=\.)\s/)[0];
  return first.length >= 20 ? first : label;
}
/**
 * R13: what this person can do on the readiness page to get a lapsed approval back, from the server's answer for the
 * center: send it again (its manager or the MDRRMO), or review what was sent (its approver, unless they sent it
 * themselves: nobody approves their own work); '' when neither. EC-3: a center that changed after it was sent is sent
 * again too, but not by its approver, who could then no longer approve it.
 */
export function reapproval(v: ReadinessRecord): '' | 'send' | 'review' {
  const k = v.capabilities;
  if (!k) return '';
  if (v.declaration?.state === 'submitted' && k.approve && !sentByThisPerson(v)) return 'review';
  if (v.declaration?.state === 'submitted' && !sentChanged(v)) return '';
  return k.prepare && k.submit ? 'send' : '';
}

interface Card {
  id: string;
  name: string;
  barangay: string;
  barangayId: string;
  status: string;
  /** The approved limit when there is one, else the size the profile reports. */
  capacity: number | null;
  reported: number | null;
  limit: number | null;
  /** The profile's manager and contact, as staff recorded them (blank when not recorded). */
  contact: string;
  /** From the centre's readiness record; null when the person cannot read it or it has none. */
  counts: RTotals | null;
  /** EC-2: the record was read and holds no count: no one was ever checked in there. */
  uncounted: boolean;
  services: number;
  sample: boolean;
  lat: number | null;
  lng: number | null;
  /** The readiness record says approved (null: not read). */
  approved: boolean | null;
  /** FI-50: whether the approval is in force now (null: not read). */
  ready: Ready | null;
  /** R13: why a lapsed approval no longer holds, or why check-in is stopped ('' when neither, or when not said). */
  why: string;
  /** R13: what this person can do about a lapsed approval on the readiness page. */
  reapprove: '' | 'send' | 'review';
  /** EC-5: its profile changed, so its Setup is linked again first, on the center's own page. */
  relink?: boolean;
  /** When the people inside last changed (the readiness counter). */
  updated: string | null;
  /** Setup parts saved, of five (null: the setup was not read). */
  setupDone: number | null;
  /** Rooms in the setup (null: not read). */
  rooms: number | null;
  /** P3-7 (26 Dec 2026): when the server last answered for its count and for its setup ('' while it never did). */
  countAt: string;
  setupAt: string;
}
/** What a card holds of a center's readiness, and of its setup, before they are read. */
const NO_COUNT = {
  counts: null,
  uncounted: false,
  limit: null,
  approved: null,
  ready: null,
  why: '',
  reapprove: '' as const,
  relink: false,
  updated: null,
  countAt: '',
};
const NO_SETUP = { setupDone: null, rooms: null, setupAt: '' };
/** The answer for one center: its record, one that isn't this person's to read, or none (a failure to try again). */
type Answer<T> = T | 'refused' | null;
async function answer<T>(read: Promise<T>): Promise<Answer<T>> {
  try {
    return await read;
  } catch (e) {
    return notTheirs(e) ? 'refused' : null;
  }
}
/** What reading the counts or the setups has to say on the board, and from when the parts that stayed are. */
interface Said {
  say: string;
  failed?: boolean;
  from?: string;
}
const NOTHING: Said = { say: '' };

type View = 'grid' | 'list' | 'map';

/**
 * FE-01 Sakuna › Evacuation centres board (API builds; `centresEntryGuard` still decides who lands here). The centres
 * are the managed centre profiles (`GET /staff/centre-profiles`, reported status, capacity and services); the people
 * inside and the places held come from each centre's readiness record (`GET /staff/centre-readiness/:id`) when the
 * person holds Centre readiness. A centre without one says so; nothing is estimated.
 */
@Component({
  selector: 'app-sakuna-centres-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, AsOf, ListState, BarangayFilter, BarangayChips, CentresMap],
  template: `
    <app-page-frame [tab]="tab" active="evacuation-centres" title="Evacuation centers" [board]="true" [live]="true" icon="building" [desc]="desc">
      @if (canAdd()) { <a inBanner class="btn light" routerLink="/sakuna/centre-profiles/profile/new"><app-icon name="plus" [size]="16" />Add center</a> }
      @if (canUpload()) { <a inBanner class="btn light" routerLink="/sakuna/evacuation-centres/intake/bulk"><app-icon name="doc" [size]="16" />Upload center profiles</a> }
      @if (canCheckIn()) { <!-- Check-in is one page: the center, the family search and the form (Kim, 16 Dec 2026). -->
      <a inBanner class="btn light" [routerLink]="checkInLink()"><app-icon name="qr" [size]="16" />Check in a family</a> }
      <div bannerAside class="meter" role="group" aria-label="Places used">
        <div class="mtop"><span>Places used</span>@if (totals().known) { <b>{{ fmt(totals().present) }}</b><span>of {{ fmt(totals().capacity) }}</span> } @else { <b>–</b> }</div>
        <span class="mbar" aria-hidden="true"><i class="used" [style.width.%]="totals().usedPct"></i><i class="held" [style.width.%]="totals().heldPct"></i></span>
        <div class="mfoot">@if (totals().known) { <span>{{ fmt(totals().families) }} families</span><span>{{ fmt(totals().reserved) }} places held for arrivals</span>@if (totals().rest; as r) { <span class="mrest">{{ r }}</span> } } @else { <span>{{ totals().why }}</span> }</div>
      </div>
    </app-page-frame>
    <!-- One bar per page (owner, 11 Dec 2026): the sections are the bar; Status and Sort are dropdowns on its row. -->
    <div class="viewrow">
      <app-board-tabs label="Evacuation centers sections" [tabs]="chips()" [selected]="'/sakuna/evacuation-centres'" />
      <app-as-of [at]="asOf()" [busy]="busy()" label="Refresh the centers" (again)="load()" />
      <div class="vfields">
        <!-- Barangay filter (owner, 15 Dec 2026): a checklist in a pop-up card, shared with Map. -->
        @if (brgyOptions().length > 1) { <app-barangay-filter [options]="brgyOptions()" [shown]="shown().length" /> }
        <label class="vfield"><span>Status</span>
          <select aria-label="Filter by status" (change)="setStatus($any($event.target).value)">
            <option value="" [selected]="filter() === ''">All{{ listed() ? ' (' + inBrgy().length + ')' : '' }}</option>
            <optgroup label="Status">
              @for (s of statuses; track s) { <option [value]="s" [selected]="filter() === s">{{ s }}{{ listed() ? ' (' + countOf(s) + ')' : '' }}</option> }
            </optgroup>
            <!-- FI-50: which centers can take people now, from each center's readiness (only for people who can read it). -->
            @if (canCount()) {
              <optgroup label="Taking people">
                @for (f of readyFilters; track f[0]) { <option [value]="f[0]" [selected]="filter() === f[0]">{{ f[1] }}{{ listed() && allIn() ? ' (' + countOf(f[0]) + ')' : '' }}</option> }
              </optgroup>
            }
          </select>
        </label>
        <label class="vfield">
          <select aria-label="Sort" (change)="sort.set($any($event.target).value)">
            <option value="full" [selected]="sort() === 'full'">Fullest first</option>
            <option value="name" [selected]="sort() === 'name'">A to Z</option>
          </select>
        </label>
        <!-- Centers design (owner, 15 Dec 2026): List, Grid and Map in one place, remembered per person. -->
        <div class="seg" role="group" aria-label="View">
          @for (v of views; track v[0]) { <button type="button" class="vbtn" [class.on]="view() === v[0]" [attr.aria-pressed]="view() === v[0]" [title]="v[1]" (click)="setView(v[0])"><app-icon [name]="v[2]" [size]="16" /><span class="sr-only">{{ v[1] }}</span></button> }
        </div>
        <!-- Owner (17 Dec 2026, "tidy up this UI"): Print prints the list as filtered, so it sits with the filters; the
             banner keeps the three things people start (four buttons wrapped onto a second line). -->
        @if (listed()) { <button type="button" class="btn small" title="Print this list" [disabled]="waiting()" (click)="print()"><app-icon name="print" [size]="16" /><span class="sr-only">Print</span></button> }
      </div>
    </div>
    <app-barangay-chips [options]="brgyOptions()" />
    @if (countsNote()) { <p class="notice warn" role="status">{{ countsNote() }} @if (countsFailed()) { <button type="button" class="btn small" [disabled]="busy()" (click)="load()">Try again</button> }</p> }
    <app-list-state [loading]="loading()" [error]="error()" [count]="shown().length" what="evacuation centers"
      [empty]="emptyText()" [icon]="cards().length ? 'sliders' : 'building'"
      [hint]="cards().length ? '' : 'Centers you add show up here.'" (retry)="load()" />
    @if (shown().length) {
      @if (view() === 'grid') {
        <div class="gridbox"><div class="grid" [attr.aria-busy]="busy()">
          @for (c of shown(); track c.id) {
            <article class="ccard">
              <div class="chead">
                <div class="cname"><h2><a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a></h2>
                  <p class="bnote">{{ c.barangay || 'Barangay ' + noBarangay() }}@if (c.sample) { · Sample record }</p></div>
                <span [class]="'tag tone-' + tone(c.status)">{{ c.status }}</span>
              </div>
              <div class="cfull">
                <div class="cnum">@if (c.counts) { <b>{{ inside(c) }}</b> }<span>{{ ofText(c) }}</span><span class="bnote csub">{{ sub(c) }}</span></div>
                <span class="cbar" aria-hidden="true"><i [class]="'used tone-' + bandTone(c)" [style.width.%]="usedPct(c)"></i><i class="held" [style.width.%]="heldPct(c)"></i></span>
                @if (insideLink(c)) { <a class="inlink" [routerLink]="['/sakuna/evacuation-centres/profile', c.id]" fragment="inside">People inside ({{ fmt(c.counts!.present) }})</a> }
              </div>
              <div class="cmeta">@if (setup(c); as s) { <span [class]="'tag tone-' + (c.setupDone === 4 ? 'green' : 'slate')">{{ s }}</span> }<span class="bnote">{{ counted(c) }}</span></div>
              <div class="cacts">
                @if (checkable(c)) { <a class="btn soft" [routerLink]="checkInLink()" [queryParams]="{ center: c.id }">Check in</a> }
                <!-- R13: a lapsed approval leads to getting it approved again, for someone who can act there. -->
                @if (reapproveLabel(c); as r) { <a class="btn" [routerLink]="[c.relink ? '/sakuna/evacuation-centres/profile' : '/sakuna/centre-readiness', c.id]">{{ r }}</a> }
                @else { <a class="btn" [routerLink]="['/sakuna/evacuation-centres/profile', c.id]" [attr.aria-label]="'Open ' + c.name">Open</a> }
              </div>
            </article>
          }
        </div></div>
        @if (totals().reserved > 0) { <p class="bnote">The hatched part of each bar is places held for families on their way.</p> }
      } @else if (view() === 'list') {
        <!-- FI-57 (24 Dec 2026): below 60rem each center is a short card (styles.css, table.as-cards.wide). -->
        <div class="table-wrap"><table class="ctable as-cards wide"><caption class="sr-only">Evacuation centers</caption>
          <thead><tr><th scope="col">Center</th><th scope="col">Status</th><th scope="col">How full</th><th scope="col">Setup</th><th scope="col">Last change</th><th scope="col" class="act"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>@for (c of shown(); track c.id) {
            <tr>
              <th scope="row"><a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a><span class="s">{{ c.barangay || 'Barangay ' + noBarangay() }}@if (c.sample) { · Sample record }</span></th>
              <td data-label="Status"><span [class]="'tag tone-' + tone(c.status)">{{ c.status }}</span></td>
              <td data-label="How full" class="hf"><span class="lfull">@if (c.counts) { {{ inside(c) }} }<span class="s">{{ ofText(c) }}</span></span><span class="cbar thin" aria-hidden="true"><i [class]="'used tone-' + bandTone(c)" [style.width.%]="usedPct(c)"></i><i class="held" [style.width.%]="heldPct(c)"></i></span>@if (insideLink(c)) { <a class="inlink" [routerLink]="['/sakuna/evacuation-centres/profile', c.id]" fragment="inside">People inside ({{ fmt(c.counts!.present) }})</a> }</td>
              <td data-label="Setup">@if (setup(c); as s) { <span [class]="'tag tone-' + (c.setupDone === 4 ? 'green' : 'slate')">{{ s }}</span> } @else { <span class="s">Not shown</span> }</td>
              <td data-label="Last change"><span class="s">{{ counted(c) }}</span></td>
              <td class="act">@if (checkable(c)) { <a class="btn small soft" [routerLink]="checkInLink()" [queryParams]="{ center: c.id }">Check in</a> } @else if (reapproveLabel(c); as r) { <a class="btn small" [routerLink]="[c.relink ? '/sakuna/evacuation-centres/profile' : '/sakuna/centre-readiness', c.id]">{{ r }}</a> } @else { <a class="btn small" [routerLink]="['/sakuna/evacuation-centres/profile', c.id]" [attr.aria-label]="'Open ' + c.name">Open</a> }</td>
            </tr>
          }</tbody>
        </table></div>
      } @else {
        <app-centres-map [centres]="mapCentres()" [checkInLink]="checkInLink()" />
      }
    }
  `,
  styles:
    BOARD_STYLES +
    SAKUNA_BOARD_STYLES +
    `
    /* No dead space (owner, 15 Dec 2026): an empty chips row or list state takes no gap above the centers. */
    app-barangay-chips:empty, app-list-state:empty { display: none; }
    .viewrow > .vfields { flex-wrap: wrap; justify-content: flex-end; }
    /* On a phone the tabs fill their own line, so here the time comes after the last filter. */
    @media (max-width: 700px) { .viewrow > .vfields { display: contents; } .viewrow > app-as-of { order: 1; } }
    /* One row at 1440 (owner, 15 Dec 2026), and at 1366 with the time and Refresh in it (26 Dec 2026): the view switch and
       Print are icon buttons, named for screen readers and on hover, and the boxes stand closer. */
    @media (min-width: 1340px) and (max-width: 1440px) { .viewrow { column-gap: var(--s-2); } .viewrow > .vfields { gap: var(--s-1); } }
    .seg .vbtn { display: inline-flex; align-items: center; justify-content: center; min-width: var(--ctl-sm); padding: 0 var(--s-2); }
    .meter { flex: 0 1 320px; min-width: 0; display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); background: var(--on-brand-soft); border: 1px solid var(--on-brand-line); color: var(--white); }
    .mtop { display: flex; align-items: baseline; gap: var(--s-2); font-size: var(--fs-xs); }
    .mtop span:first-child { flex: 1; opacity: .85; }
    .mtop b { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; font-variant-numeric: tabular-nums; }
    .mbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--on-brand-line); overflow: hidden; }
    .mbar .used { background: var(--gold); }
    .mbar .held { background: repeating-linear-gradient(135deg, var(--gold) 0 3px, transparent 3px 6px); }
    .mfoot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); opacity: .85; }
    .mfoot .mrest { flex: 1 1 100%; }
    @media (max-width: 480px) { .meter { flex: 1 1 100%; } }
    /* No dead space (live test, 25 Dec 2026): the cards fill every row whatever their number. Twelve parts to a row: three
       cards of four (two of six, or four of three, by the room there is); when one or two would be left alone in the last
       row, the last cards share it evenly: four centers stand two and two, five stand three and two. */
    .gridbox { container: centres / inline-size; }
    .grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s-4); }
    .grid > .ccard { grid-column: span 12; }
    @container centres (min-width: 39rem) and (max-width: 58.99rem) {
      .grid > .ccard { grid-column: span 6; }
      .grid > .ccard:last-child:nth-child(2n + 1) { grid-column: span 12; }
    }
    @container centres (min-width: 59rem) and (max-width: 78.99rem) {
      .grid > .ccard { grid-column: span 4; }
      .grid:has(> .ccard:last-child:nth-child(3n + 1)) > .ccard:nth-last-child(-n + 4):not(:only-child),
      .grid:has(> .ccard:last-child:nth-child(3n + 2)) > .ccard:nth-last-child(-n + 2) { grid-column: span 6; }
      .grid > .ccard:only-child { grid-column: span 12; }
    }
    @container centres (min-width: 79rem) {
      .grid > .ccard { grid-column: span 3; }
      .grid:has(> .ccard:last-child:nth-child(4n + 1)) > .ccard:nth-last-child(-n + 5):not(:only-child),
      .grid:has(> .ccard:last-child:nth-child(4n + 3)) > .ccard:nth-last-child(-n + 3) { grid-column: span 4; }
      .grid:has(> .ccard:last-child:nth-child(4n + 1)) > .ccard:nth-last-child(-n + 2):not(:only-child),
      .grid:has(> .ccard:last-child:nth-child(4n + 2)) > .ccard:nth-last-child(-n + 2) { grid-column: span 6; }
      .grid > .ccard:only-child { grid-column: span 12; }
    }
    .ccard { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-radius: var(--r-lg); background: var(--white); border: 1px solid var(--line); box-shadow: var(--shadow-sm); min-width: 0; }
    .chead { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-2); }
    .cname { min-width: 0; flex: 1 1 200px; }
    .cname h2 { font-size: var(--fs-lg); font-weight: 500; }
    .cname a { color: var(--ink); text-decoration: none; } .cname a:hover { color: var(--brand-700); text-decoration: underline; }
    .cfull { display: flex; flex-direction: column; gap: var(--s-1); }
    .cnum { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-1); } .cnum .csub { margin-left: auto; font-size: var(--fs-xs); } .cnum b { font-size: var(--fs-2xl); font-weight: 600; font-variant-numeric: tabular-nums; } .cnum span { font-size: var(--fs-sm); color: var(--muted); }
    .cmeta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .cacts { display: flex; gap: var(--s-2); margin-top: auto; } .cacts .btn { flex: 1; justify-content: center; }
    .btn.soft { background: var(--brand-50); border-color: var(--brand-200); color: var(--brand-700); }
    .table-wrap { overflow-x: auto; }
    .ctable { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--white); overflow: hidden; font-size: var(--fs-md); }
    .ctable th, .ctable td { padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); text-align: left; vertical-align: middle; }
    .ctable thead th { background: var(--brand-wash); color: var(--muted); font-weight: 500; font-size: var(--fs-sm); }
    .ctable tbody tr:last-child > * { border-bottom: 0; }
    .ctable tbody th { font-weight: 400; min-width: 12rem; }
    .ctable tbody th a { display: block; color: var(--ink); font-weight: 500; text-decoration: none; } .ctable tbody th a:hover { color: var(--brand-700); text-decoration: underline; }
    .ctable .s { display: block; font-size: var(--fs-sm); color: var(--muted); } .ctable .lfull .s { display: inline; }
    .ctable td:nth-child(3) { min-width: 10rem; }
    @media (max-width: 960px) { .ctable th, .ctable td { padding: 0 var(--s-1); border-bottom: 0; } .ctable tbody tr { padding: var(--s-2) var(--s-3); } .ctable td.hf { flex-wrap: wrap; } .ctable td.hf .cbar { flex: 1 1 100%; } .ctable tbody th { min-width: 0; } }
    .ctable .act { text-align: right; white-space: nowrap; }
    .cbar.thin { height: 6px; margin-top: var(--s-1); }
    .inlink { align-self: flex-start; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); text-decoration: none; }
    .inlink:hover { text-decoration: underline; }
    .ctable .inlink { display: inline-block; margin-top: var(--s-1); }
    .cbar { display: flex; height: var(--s-2); border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .cbar .used.tone-green { background: var(--green); } .cbar .used.tone-gold { background: var(--gold); } .cbar .used.tone-rose { background: var(--rose); } .cbar .used.tone-slate { background: var(--slate); }
    .cbar .held { background: repeating-linear-gradient(135deg, var(--gold) 0 3px, transparent 3px 6px); }
  `,
})
export class SakunaCentresBoard {
  private readonly access = inject(AccessService);
  private readonly profiles = inject(CentreProfilesApi);
  private readonly readiness = inject(CentreReadinessApi);
  private readonly configs = inject(CentreConfigurationApi);
  protected readonly views: [View, string, string][] = [
    ['list', 'List', 'list'],
    ['grid', 'Grid', 'layout'],
    ['map', 'Map', 'pin'],
  ];
  private readonly viewKey = computed(() => 'centres-board.view.' + this.access.current().id);
  protected readonly view = signal<View>('grid');
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly statuses = STATUSES;
  protected readonly readyFilters = READY_FILTERS;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly cards = signal<Card[]>([]);
  /** The centers, or their counts and setups, are being read; what was read before stays meanwhile. */
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly countsNote = signal('');
  /** Some counts didn't come (not refused): Try again reads them once more. */
  protected readonly countsFailed = signal(false);
  /** P3-7 (26 Dec 2026): when the centers were read, for whom, and in which area. */
  private readonly readAt = signal('');
  private readFor = '';
  /** The centers were read. Until then, and after a first read that failed, "All (0)" would only be a guess. */
  protected readonly listed = computed(() => !!this.readAt());
  protected readonly loading = computed(() => this.busy() && !this.listed());
  /** From when the board is: its oldest part, when some of it could not be read again. */
  protected readonly asOf = computed(() => oldest([this.readAt(), ...this.cards().flatMap((c) => [c.countAt, c.setupAt])]));
  /** Every center's count and setup is in: only then is a number beside "Taking people", or "no center", more than a guess. */
  protected readonly allIn = computed(() =>
    this.cards().every((c) => (!this.canCount() || !!c.countAt) && (!this.canSetup() || !!c.setupAt)),
  );
  /** The people inside some center are still being read for the first time: printing waits for them. */
  protected readonly waiting = computed(() => this.busy() && this.canCount() && this.cards().some((c) => !c.countAt));
  protected readonly status = signal('');
  protected readonly sort = signal<'full' | 'name'>('full');
  private epoch = 0;
  private abort: AbortController | null = null;

  /** Edge matrix O9 (25 Dec 2026): the tab counts the centers of the ticked barangays, as "All (n)" beside it does. */
  protected readonly chips = computed(() =>
    groupChips('evacuation-centres', this.access.current(), { '/sakuna/evacuation-centres': this.listed() ? this.inBrgy().length : null }),
  );
  /** Check in starts at the family search (owner, 16 Dec 2026); someone who may not register families starts at the list. */
  protected readonly checkInLink = computed(() => checkInStart(this.access));
  protected readonly canCheckIn = computed(() => !!this.checkInLink());
  /** Add center: the profile editor's own rule (Edit centre profiles with private details, not while viewing as someone). */
  protected readonly canAdd = computed(() => {
    const p = this.access.current();
    return (
      !this.access.viewingAs() &&
      canOpenSub(p, 'sakuna', 'centre-profiles') &&
      ['View', 'Edit centre profiles', 'View centre private'].every((a) => can(p, 'sakuna', 'Centre profiles', a))
    );
  });
  private readonly canSetup = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'centre-configuration') &&
      can(this.access.current(), 'sakuna', 'Centre configuration', 'View'),
  );
  /** QA (1 Dec 2026): the centre profile upload, for people who may import centre profiles (the upload page's own rule). */
  protected readonly canUpload = computed(() => {
    const p = this.access.current();
    return (
      !this.access.viewingAs() &&
      canOpenSub(p, 'sakuna', 'centre-profiles') &&
      ['View', 'Import centre profiles', 'Edit centre profiles', 'View centre private'].every((a) => can(p, 'sakuna', 'Centre profiles', a))
    );
  });
  protected readonly canCount = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'centre-readiness') && can(this.access.current(), 'sakuna', 'Centre readiness', 'View'),
  );

  private readonly brgyState = inject(BarangayFilterState);
  /** The barangays in this person's area, from the server's list. */
  private readonly brgys = signal<{ id: string; name: string }[]>([]);
  /** Edge matrix O9 (25 Dec 2026): the barangays named in the address, until the server's list gives their ids. */
  private readonly askedBrgys = signal<string | null>(null);
  /** The ticked barangays by name for the address; null when every barangay is shown. */
  private readonly brgyNames = computed(() => {
    const asked = this.askedBrgys(),
      all = this.brgys();
    if (asked !== null) return asked;
    if (!all.length || all.every((b) => this.brgyState.has(b.id))) return null;
    return all
      .filter((b) => this.brgyState.has(b.id))
      .map((b) => b.name)
      .join(',');
  });
  /** Ticks the barangays an address names ('' is none of them); names not on the list are left out. */
  private pickBrgys(names: string) {
    const want = names.split(',').filter(Boolean),
      ids = this.brgys().filter((b) => want.includes(b.name));
    this.brgyState.picked.set(want.length && !ids.length ? null : new Set(ids.map((b) => b.id)));
    this.askedBrgys.set(null);
  }
  private readAddress(q: ParamMap, opening = false) {
    this.sort.set(q.get('sort') === 'name' ? 'name' : 'full');
    const names = q.get('barangays');
    if (names === null) {
      // Opened from Map, the choice made there holds (they share it); a plain link pressed here shows every barangay.
      if (!opening) this.brgyState.picked.set(null);
    } else if (this.brgys().length) this.pickBrgys(names);
    else this.askedBrgys.set(names);
  }
  protected readonly brgyOptions = computed<BarangayOption[]>(() => {
    if (!this.listed()) return [];
    const scope = this.access.scopeFilter();
    return this.brgys()
      .filter((b) => scope === 'ALL' || b.name === scope)
      .map((b) => ({ id: b.id, name: b.name, count: this.cards().filter((c) => c.barangayId === b.id).length }));
  });
  /** For a center without a barangay's name: none on record, or the names were never read. */
  protected readonly noBarangay = computed(() => (this.brgys().length ? 'not recorded' : 'not shown'));
  /** The centers in the chosen barangays; Status counts, the list, Print list and the meter follow it (test matrix B1.4). */
  protected readonly inBrgy = computed(() => this.cards().filter((c) => this.brgyState.has(c.barangayId)));
  protected readonly emptyText = computed(() => {
    if (!this.cards().length) return 'No center profiles yet';
    if (!this.inBrgy().length)
      return this.brgyOptions().some((o) => this.brgyState.has(o.id))
        ? 'No center in the chosen barangays.'
        : 'Choose at least one barangay.';
    // Until every count is in, "none" and "(0)" would only be a guess.
    if (isReadyFilter(this.filter()) && !this.allIn())
      return this.busy()
        ? 'Reading the count of each center…'
        : 'Some centers could not be read, so none can be listed as “' + this.filterLabel() + '” yet.';
    return isReadyFilter(this.filter())
      ? 'No center in the chosen barangays is “' + this.filterLabel() + '”.'
      : 'No center has this status in the chosen barangays.';
  });
  /** The filter in force: a readiness filter counts only for someone who can read readiness. */
  protected readonly filter = computed(() => {
    const s = this.status();
    return isReadyFilter(s) && !this.canCount() ? '' : s;
  });
  protected readonly filterLabel = computed(() => READY_FILTERS.find(([k]) => k === this.filter())?.[1] ?? this.filter());
  protected readonly shown = computed(() => {
    const s = this.filter();
    const list = this.inBrgy().filter((c) => this.matches(c, s));
    return [...list].sort(
      this.sort() === 'name'
        ? (a, b) => a.name.localeCompare(b.name)
        : (a, b) => this.ratio(b) - this.ratio(a) || a.name.localeCompare(b.name),
    );
  });
  /**
   * The banner meter. 28 Dec 2026: it adds up the centers that can take families now, by the same rule as Reports (it said
   * "9 of 380" where Reports said "9 of 320": 60 places of a center whose readiness wasn't approved). `rest` names the others.
   */
  protected readonly totals = computed(() => {
    const real = this.inBrgy().filter((c) => !c.sample),
      known = real.filter((c) => c.ready === 'now' && c.counts && c.capacity),
      shut = real.filter((c) => c.countAt && c.ready && c.ready !== 'now'),
      left = shut.reduce((n, c) => n + (c.counts?.present ?? 0), 0),
      inside = left ? (left === 1 ? ' 1 person is inside.' : ' ' + this.fmt(left) + ' people are inside.') : '';
    const present = known.reduce((n, c) => n + c.counts!.present, 0),
      reserved = known.reduce((n, c) => n + c.counts!.reserved, 0);
    const families = known.reduce((n, c) => n + c.counts!.present_families, 0),
      capacity = known.reduce((n, c) => n + (c.capacity ?? 0), 0);
    const why = !this.listed()
      ? this.error()
        ? 'The centers could not be read.'
        : 'Loading…'
      : !this.canCount()
        ? 'People inside are counted under Center readiness, which your access does not include.'
        : this.waiting()
          ? 'Reading the count of each center…'
          : this.inBrgy().some((c) => !c.countAt)
            ? 'The people inside could not be read.'
            : shut.length
              ? 'No center can take families now: check-in isn’t open in any of them.' + inside
              : this.inBrgy().length < this.cards().length
                ? 'No center in the chosen barangays has a readiness count yet.'
                : 'No center has a readiness count yet.';
    return {
      known: known.length > 0,
      present,
      reserved,
      families,
      capacity,
      usedPct: capacity ? Math.min(100, (present / capacity) * 100) : 0,
      heldPct: capacity ? Math.min(100 - Math.min(100, (present / capacity) * 100), (reserved / capacity) * 100) : 0,
      why,
      rest:
        known.length && shut.length
          ? (shut.length === 1 ? shut[0].name + ' isn’t counted' : this.fmt(shut.length) + ' other centers aren’t counted') +
            ': check-in isn’t open there.' +
            inside
          : '',
    };
  });
  protected readonly desc = 'Every center, how full it is and how far its setup has got, in one place.';

  protected readonly mapCentres = computed<MapCentre[]>(() =>
    this.shown().map((c) => ({
      id: c.id,
      name: c.name,
      barangay: c.barangay || 'Barangay ' + this.noBarangay(),
      status: c.status,
      tone: this.tone(c.status),
      lat: c.lat,
      lng: c.lng,
      inside: c.counts ? this.inside(c) : '',
      ofShort: c.counts
        ? '/ ' + (c.capacity ? this.fmt(c.capacity) : 'capacity not recorded')
        : this.readingCount(c)
          ? 'Reading the count…'
          : 'Not counted',
      usedPct: this.usedPct(c),
      heldPct: this.heldPct(c),
      band: this.bandTone(c),
      counted: this.counted(c),
      sub: this.sub(c),
      setup: this.setup(c),
      canCheck: this.checkable(c),
    })),
  );

  constructor() {
    // FI-50, FI-19: the filter comes from the URL (?status=), so a figure elsewhere can open the board filtered.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((q) => {
      const v = q.get('status') ?? '';
      this.status.set((STATUSES as readonly string[]).includes(v) || isReadyFilter(v) ? v : '');
    });
    this.readAddress(this.route.snapshot.queryParamMap, true);
    keepInAddress(
      () => ({ sort: this.sort() === 'name' ? 'name' : null, barangays: this.brgyNames() }),
      (q) => this.readAddress(q),
    );
    effect(() => {
      const key = this.viewKey();
      untracked(() => {
        const v = loadPref<string>(key, 'grid');
        this.view.set(v === 'list' || v === 'map' ? v : 'grid');
      });
    });
    effect(() => {
      this.access.current();
      this.access.signedIn();
      this.access.scopeFilter();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.epoch++;
      this.abort?.abort();
    });
  }

  private clear() {
    this.cards.set([]);
    this.readAt.set('');
    this.countsNote.set('');
    this.countsFailed.set(false);
  }
  /**
   * Reads the centers, then their counts and setups. P3-7 (26 Dec 2026): what was read before stays meanwhile, and when a
   * read fails, for the same person and area; the reason then says from when it is.
   */
  async load() {
    const key = JSON.stringify([
        this.access.current().id,
        this.access.signedIn()?.id,
        this.access.scopeFilter(),
        this.canCount(),
        this.canSetup(),
      ]),
      epoch = ++this.epoch;
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    if (key !== this.readFor) this.clear();
    else if (this.countsFailed()) this.countsNote.set('');
    this.readFor = key;
    this.busy.set(true);
    this.error.set('');
    this.countsFailed.set(false);
    try {
      let noNames: unknown = null;
      const [rows, refs] = await Promise.all([
        this.allProfiles(abort.signal),
        this.profiles.barangays(abort.signal).then(
          (r) => r.items,
          (e: unknown) => ((noNames = e), null),
        ),
      ]);
      if (epoch !== this.epoch) return;
      // The barangays' names read before still hold when they can't be read again. Without any, the centers of one
      // barangay can't be told from the others, so nothing is claimed about them.
      const barangays = refs ?? this.brgys(),
        scope = this.access.scopeFilter();
      if (noNames && !barangays.length && scope !== 'ALL') throw noNames;
      const names = new Map(barangays.map((b) => [b.id, b.name])),
        before = new Map(this.cards().map((c) => [c.id, c]));
      this.brgys.set(barangays);
      const asked = this.askedBrgys();
      if (asked !== null && barangays.length) this.pickBrgys(asked);
      const cards = rows.map((r) => this.card(r, names, before.get(r.id))).filter((c) => scope === 'ALL' || c.barangay === scope);
      this.cards.set(cards);
      this.readAt.set(new Date().toISOString());
      const said = await Promise.all([
        noNames && !barangays.length ? { say: 'The names of the barangays could not be read.', failed: true } : NOTHING,
        this.canCount() && cards.length ? this.loadCounts(epoch, abort.signal) : NOTHING,
        this.canSetup() && cards.length ? this.loadSetups(epoch, abort.signal) : NOTHING,
      ]);
      if (epoch !== this.epoch) return;
      this.countsFailed.set(said.some((x) => x.failed));
      this.countsNote.set(
        said
          .map((x) => x.say)
          .filter(Boolean)
          .join(' ') + shownFrom(oldest(said.map((x) => x.from ?? ''))),
      );
    } catch (e) {
      if (epoch !== this.epoch || abort.signal.aborted) return;
      if (isRefused(e)) this.clear();
      this.error.set(
        e instanceof ApiError && e.status === 403
          ? 'Your access does not include the center profiles.'
          : describeError(e) + shownFrom(this.asOf()),
      );
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private async allProfiles(signal: AbortSignal) {
    const out: ManagedCentre[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const p = await this.profiles.list(cursor, signal);
      out.push(...p.items);
      if (!p.next_cursor) break;
      cursor = p.next_cursor;
    }
    return out;
  }

  /**
   * People inside and places held, from the readiness records of the centres assigned to this person. A count that did
   * not come leaves the one read before; a center that is no longer this person's to count loses it.
   */
  private async loadCounts(epoch: number, signal: AbortSignal): Promise<Said> {
    try {
      const ids = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const p = await this.readiness.centres('', cursor, signal);
        p.items.forEach((c) => ids.add(c.id));
        if (!p.next_cursor) break;
        cursor = p.next_cursor;
      }
      // Sakuna review (23 Dec 2026): someone who sees every center (Super Admin) has no assignment list, so the board said
      // "Not counted" while each center's own page showed its count. With no list, read each center's record directly,
      // as the center page does; one the person cannot see stays "Not counted".
      const want = this.cards()
        .filter((c) => !ids.size || ids.has(c.id))
        .slice(0, MAX_COUNTS);
      const by = new Map(await Promise.all(want.map(async (c) => [c.id, await answer(this.readiness.get(c.id, signal))] as const)));
      if (epoch !== this.epoch) return NOTHING;
      const now = new Date().toISOString(),
        unread = this.cards().filter((c) => by.get(c.id) === null),
        older = unread.filter((c) => c.countAt),
        never = unread.length - older.length;
      this.cards.update((all) =>
        all.map((c) => {
          const v = by.get(c.id);
          if (v === null) return c;
          if (!v || v === 'refused') return { ...c, ...NO_COUNT, capacity: c.reported, countAt: now };
          const limit = factsInForce(v)?.centre_limit ?? v.declaration?.material?.centre_limit ?? null;
          return {
            ...c,
            countAt: now,
            counts: countsOf(v),
            uncounted: !countsOf(v) && !v.applicability?.reasons.includes('READINESS_PRIVATE_REQUIRED'),
            // The approved limit, as on the center's own page ("0 of 40 approved places"), before the reported size.
            limit,
            capacity: limit ?? c.reported,
            approved: approvalCounts(v),
            ready: readinessNow(v),
            why: lapseReason(v),
            reapprove: reapproval(v),
            relink: !!v.applicability?.reasons.includes('READINESS_SOURCE_CHANGED'),
            updated: v.counter?.updated_at ?? null,
          };
        }),
      );
      const some = (n: number) => (n === 1 ? 'The count of 1 center' : 'The counts of ' + n + ' centers');
      if (unread.length)
        return {
          failed: true,
          from: oldest(older.map((c) => c.countAt)),
          say: [
            never ? some(never) + ' could not be read, so the places used leave ' + (never === 1 ? 'it' : 'them') + ' out.' : '',
            older.length ? some(older.length) + ' could not be read again.' : '',
          ]
            .filter(Boolean)
            .join(' '),
        };
      // The meter itself names the centers where check-in isn't open; here only those this person isn't shown.
      const missing = this.cards().filter((c) => !c.counts && (!c.ready || c.ready === 'now')).length;
      if (!missing || missing === this.cards().length) return NOTHING;
      return {
        say:
          missing === 1
            ? 'The count of 1 center isn’t in your access, so it is left out of the places used.'
            : 'The counts of ' + missing + ' centers aren’t in your access, so they are left out of the places used.',
      };
    } catch (e) {
      if (epoch !== this.epoch || signal.aborted) return NOTHING;
      if (notTheirs(e)) this.cards.update((all) => all.map((c) => ({ ...c, ...NO_COUNT, capacity: c.reported })));
      const from = oldest(this.cards().map((c) => c.countAt));
      return { failed: true, from, say: 'The people inside could not be read' + (from ? ' again. ' : '. ') + describeError(e) };
    }
  }

  /**
   * How far each center's setup has got, from its configuration (one read each, the same cap as the counts). One that
   * can't be read keeps what was read before; for someone who may not see it, it is left out.
   */
  private async loadSetups(epoch: number, signal: AbortSignal): Promise<Said> {
    try {
      const ids = new Map<string, string>();
      let cursor: string | undefined;
      for (let page = 0; page < 5; page++) {
        const p = await this.configs.centres(cursor, signal);
        p.items.forEach((c) => c.configuration_id && ids.set(c.id, c.configuration_id));
        if (!p.next_cursor) break;
        cursor = p.next_cursor;
      }
      const want = this.cards()
        .filter((c) => ids.has(c.id))
        .slice(0, MAX_COUNTS);
      const by = new Map(await Promise.all(want.map(async (c) => [c.id, await answer(this.configs.get(ids.get(c.id)!, signal))] as const)));
      if (epoch !== this.epoch) return NOTHING;
      const setupAt = new Date().toISOString(),
        unread = this.cards().filter((c) => by.get(c.id) === null),
        from = oldest(unread.map((c) => c.setupAt));
      this.cards.update((all) =>
        all.map((c) => {
          const v = by.get(c.id);
          if (v === null) return c;
          if (v && v !== 'refused')
            return { ...c, setupDone: setupParts(v).filter(Boolean).length, rooms: v.inventory.rooms.length, setupAt };
          // A center with no configuration yet has none of its five parts saved.
          return ids.has(c.id) ? { ...c, ...NO_SETUP, setupAt } : { ...c, setupDone: 0, rooms: 0, setupAt };
        }),
      );
      if (!unread.length) return NOTHING;
      return {
        failed: true,
        from,
        say:
          'The setup of ' +
          (unread.length === 1 ? '1 center' : unread.length + ' centers') +
          ' could not be read' +
          (from ? ' again.' : '.'),
      };
    } catch (e) {
      if (epoch !== this.epoch || signal.aborted) return NOTHING;
      if (notTheirs(e)) {
        const setupAt = new Date().toISOString();
        this.cards.update((all) => all.map((c) => ({ ...c, ...NO_SETUP, setupAt })));
        return NOTHING;
      }
      const from = oldest(this.cards().map((c) => c.setupAt));
      return { failed: true, from, say: 'The centers’ setup could not be read' + (from ? ' again.' : '.') };
    }
  }

  /** `old`: the center's card on the board, whose count and setup stay until they are read again. */
  private card(r: ManagedCentre, names: Map<string, string>, old?: Card): Card {
    const p = r.state.profile,
      svc = normalizedReportedServices(p.reported_services),
      reported = p.reported_capacity && p.reported_capacity > 0 ? p.reported_capacity : null;
    return {
      ...NO_COUNT,
      ...NO_SETUP,
      ...old,
      id: r.id,
      name: p.name,
      barangay: names.get(p.barangay_id) ?? '',
      barangayId: p.barangay_id,
      status: p.reported_status,
      capacity: old?.limit ?? reported,
      reported,
      contact: [p.manager, p.contact]
        .map((x) => (x ?? '').trim())
        .filter(Boolean)
        .join(' · '),
      services: Object.values(svc).filter((v) => v === 'available').length,
      sample: r.state.sample_origin,
      lat: p.latitude,
      lng: p.longitude,
    };
  }

  /** FE-27: the centres shown (this status filter and order) as an A4 list. */
  protected print() {
    const s = this.filter();
    printSheet({
      title: 'Evacuation centers',
      by: this.access.current().role,
      // P8 (25 Dec 2026): barangays chosen are a filter too: an empty one doesn't mean there are no centers.
      empty: s || this.brgyNote() ? 'No center matches these filters.' : 'No center profiles yet.',
      lines: [
        (this.brgyNote() ? this.brgyNote() + ' · ' : '') +
          (s ? (isReadyFilter(s) ? 'Showing: ' : 'Status: ') + this.filterLabel() + ' · ' : '') +
          this.shown().length +
          (this.shown().length === 1 ? ' center' : ' centers'),
        // P3-7: the foot says when it was printed, so a list that could not be read again says how old it is.
        ...[this.error(), this.countsFailed() ? this.countsNote() : ''].filter(Boolean),
      ],
      heads: ['Center', 'Barangay', 'Status', 'Capacity', 'Present now', 'Contact'],
      rows: this.shown().map((c) => [
        c.name + (c.sample ? ' (sample record)' : ''),
        c.barangay || (this.brgys().length ? 'Not recorded' : 'Not shown'),
        c.status,
        // Portal/app mismatch (24 Dec 2026): the resident app says a capacity is "Not recorded" (preparedness_cards.dart).
        c.capacity ? this.fmt(c.capacity) : 'Not recorded',
        c.counts
          ? this.fmt(c.counts.present) +
            ' people, ' +
            this.fmt(c.counts.present_families) +
            (c.counts.present_families === 1 ? ' family' : ' families')
          : 'Not counted',
        c.contact || 'Not recorded',
      ]),
    });
  }

  /** For Print list: which barangays were chosen, when not all. */
  private brgyNote() {
    const opts = this.brgyOptions(),
      on = opts.filter((o) => this.brgyState.has(o.id));
    return on.length < opts.length ? 'Barangays: ' + (on.map((o) => o.name).join(', ') || 'none') : '';
  }
  private ratio(c: Card) {
    return c.counts && c.capacity ? c.counts.present / c.capacity : -1;
  }
  protected pct(c: Card) {
    return Math.round(this.ratio(c) * 100);
  }
  protected usedPct(c: Card) {
    return c.counts && c.capacity ? Math.min(100, (c.counts.present / c.capacity) * 100) : 0;
  }
  protected heldPct(c: Card) {
    return c.counts && c.capacity ? Math.min(100 - this.usedPct(c), (c.counts.reserved / c.capacity) * 100) : 0;
  }
  protected bandTone(c: Card) {
    if (!c.capacity || !c.counts) return 'slate';
    const r = this.ratio(c);
    return r > 0.9 ? 'rose' : r >= 0.7 ? 'gold' : 'green';
  }
  protected tone(s: string) {
    return toneOf(s);
  }
  protected setView(v: View) {
    this.view.set(v);
    savePref(this.viewKey(), v);
  }
  /** "412" (people inside), or a dash when the center is not counted. */
  protected inside(c: Card) {
    return c.counts ? this.fmt(c.counts.present) : '–';
  }
  /** Its count is still on the way: it read "Not counted" and "not shown" for as long as a slow line took. */
  private readingCount(c: Card) {
    return !c.countAt && this.busy() && this.canCount();
  }
  /** "of 600 · 69%", "· capacity not recorded", or why there is no count. */
  protected ofText(c: Card) {
    if (this.readingCount(c)) return 'Reading the count…';
    if (!c.counts) return c.capacity ? 'Not counted · ' + this.fmt(c.capacity) + ' places' : 'Not counted';
    return c.capacity ? 'of ' + this.fmt(c.capacity) + ' · ' + this.pct(c) + '%' : '· capacity not recorded';
  }
  protected sub(c: Card) {
    // EC-2 (25 Dec 2026): a record that wasn't read, or whose count is private, says nothing about who is inside.
    if (this.readingCount(c)) return c.capacity ? this.fmt(c.capacity) + ' places' : 'No capacity on record';
    if (!c.counts && !c.uncounted) return 'People inside not shown';
    if (!c.counts) return c.capacity ? 'No one checked in on record' : 'No capacity on record';
    const f = c.counts.present_families,
      r = c.counts.reserved;
    return (
      this.fmt(f) + (f === 1 ? ' family' : ' families') + ' · ' + this.fmt(r) + (r === 1 ? ' place' : ' places') + ' held for arrivals'
    );
  }
  protected setup(c: Card) {
    return c.setupDone === null ? '' : c.setupDone === 4 ? 'Setup saved' : 'Setup ' + c.setupDone + ' of 4';
  }
  /** The last-change line: what stops check-in first, else when the count last changed. */
  protected counted(c: Card) {
    if (c.rooms === 0) return 'Rooms not set up';
    if (c.ready === 'stopped') return 'Check-in stopped · ' + c.why;
    if (c.ready === 'lapsed') return 'Approval lapsed' + (c.why ? ' · ' + c.why : '');
    if (c.approved === false) return 'Readiness not approved';
    if (c.counts && c.counts.present === 0 && c.counts.reserved === 0) return 'No one inside';
    if (c.updated) return 'Updated ' + dayTime(c.updated);
    return c.approved === null ? (this.readingCount(c) ? 'Reading its readiness…' : 'Readiness not shown') : 'Readiness approved';
  }
  /**
   * Check in only where readiness is approved and in force, and the center takes people (Open or Standby). FI-50: a
   * lapsed approval no longer offers Check in (the check-in page refused it).
   */
  protected checkable(c: Card) {
    return this.canCheckIn() && c.ready === 'now' && (c.status === 'Open' || c.status === 'Standby');
  }
  /** FI-50: approved and in force, Open or Standby, and not full (people inside and places held under its limit). */
  protected canTake(c: Card) {
    if (c.ready !== 'now' || (c.status !== 'Open' && c.status !== 'Standby')) return false;
    return !c.capacity || !c.counts || c.counts.present + c.counts.reserved < c.capacity;
  }
  protected matches(c: Card, s: string) {
    switch (s) {
      case '':
        return true;
      case 'can-take':
        return this.canTake(c);
      case 'in-use':
        return !!c.counts && c.counts.present > 0;
      case 'lapsed':
        return c.ready === 'lapsed';
      case 'not-set-up':
        return c.rooms === 0 || c.ready === 'not-set-up';
      default:
        return c.status === s;
    }
  }
  protected countOf(s: string) {
    return this.inBrgy().filter((c) => this.matches(c, s)).length;
  }
  /** R13: the button that gets a lapsed approval back, for someone who can open readiness and act there. */
  protected reapproveLabel(c: Card) {
    if (!this.canCount() || c.ready !== 'lapsed' || !c.reapprove) return '';
    return c.reapprove === 'review' ? 'Review approval' : 'Send for approval again';
  }
  /** FI-50: the families inside, on the center's own page, for someone who can open its readiness. */
  protected insideLink(c: Card) {
    return this.canCount() && !!c.counts && c.counts.present > 0;
  }
  /** The filter goes into the URL, so Back and a shared link keep it. */
  protected setStatus(v: string) {
    this.status.set(v);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: v || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected fmt(n: number) {
    return num(n);
  }
}
