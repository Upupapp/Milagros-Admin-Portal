import { Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { advisoriesLeftOut, limitedArea, noAdvisoryLine } from '../../core/advisory-scope';
import { ApiError, describeError, noSuchRecord } from '../../core/api-client';
import { CentresInside, centresInside, listed } from '../../core/centres-inside';
import { mapPoint } from '../../core/centre-map';
import { Clock } from '../../core/clock';
import { ServerClock } from '../../core/server-clock';
import { noAnswer } from '../../core/lost-answer';
import {
  CasualtyListKept,
  Disaster,
  DisasterItem,
  DisasterSitrep,
  DisasterState,
  DisastersApi,
  HAZARDS,
  HAZARD_LABEL,
  Hazard,
  LEVELS,
  LEVEL_LABEL,
  LEVEL_TONE,
  Level,
  PinnedDisasters,
  SitrepSchedule,
  TIER_LABEL,
  canGenerateSitrep,
  canMakeSitrep,
  canManageDisasters,
  canReadDisasters,
  canSetSitrepSchedule,
  DisasterEnds,
  opensReports,
  sitrepOverdue,
  untilText,
  lateText,
  showsLevel,
} from '../../core/disasters-api';
import {
  DISASTER_START_LABELS,
  DisasterStart,
  blankDisasterStart,
  disasterStartBody,
  disasterStartErrors,
  disasterStartReady,
  firstDisasterStartError,
  freshDisasterStart,
} from '../../core/disaster-start';
import { NOT_IN_ACCESS, isRefused, readProblem } from '../../core/refused-read';
import { DisasterStartFields } from './disaster-start-fields';
import { FinalReport, SavedReports, addedAfterDue, finalReports, savedReports } from '../../core/final-reports';
import { ExecutiveApi } from '../../core/executive-api';
import { canImportSakuna } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { ChipRow, Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTab, BoardTabs } from '../board/board-kit';
import { NotHere } from '../not-here';
import { Pager, pageOf } from '../pager';
import { BannerFigure, PageFrame } from '../page-frame';
import { ListState } from './live-bits';
import { dayTime, fmtDate } from '../../core/dates';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import {
  IncidentRegisterApi,
  RegisterItem,
  recordRoute,
  reviewedNoTeam,
  statusLabel,
  statusTone,
  typeLabel,
} from '../../core/incident-register-api';
import { AdvisoryInEffect, SakunaAnalyticsApi, last90, needsLatest, newField } from '../../core/sakuna-analytics-api';
import { KpiCard } from '../kpi-card';
import { waited } from '../board/board-kit';
import { IncidentMap, MapPin, isClosed } from './incident-map';
import { num } from '../../core/money';
import { DISASTER_STATE_LABEL, DISASTER_STATE_TONE } from '../../core/status';
import { printSheet } from '../../core/print';
import { ReliefApi, type ReliefCycle } from '../../core/relief-api';
import { ReliefIntakeApi } from '../../core/relief-intake-api';
import { ReliefListsApi } from '../../core/relief-lists-api';
import { seesAllRelief } from '../../core/relief-catalogue-access';
import { textHas } from '../../core/text-match';
import { countHandedOut } from './relief-operations';
import { outdatedSignal, reliefOpen, situationSheet } from './disaster-situation';
import { WhoCanNote } from './who-can';

/** The disaster page's own tabs (`?tab=`), Response first; the other tabs of the row are pages of their own. */
type Part = 'response' | 'sitreps' | 'evacuation';
/** What "Mark as completed?" reads: the disaster's own figures (incidents and damage), and the three other modules. */
type OpenPart = 'own' | 'centres' | 'relief' | 'advisories';
/** The newest linked reports read for the Response tab (the register's largest page). */
const LINKED_MAX = 100;
/** Where they are, beside a figure (no dead space, 29 Dec 2026): the places with most first; more than three: two and the rest together. */
function where(places: string[]): { name: string; n: number }[] {
  const n = new Map<string, number>();
  for (const p of places) n.set(p || 'Not recorded', (n.get(p || 'Not recorded') ?? 0) + 1);
  return mostFirst([...n].map(([name, count]) => ({ name, n: count })));
}
function mostFirst(places: { name: string; n: number }[]) {
  const all = places.filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return all.length > 3 ? [...all.slice(0, 2), { name: 'Elsewhere', n: all.slice(2).reduce((sum, x) => sum + x.n, 0) }] : all;
}
const PIPE: [string, string, string][] = [
  ['received', 'Received', 'var(--brand)'],
  ['validated', 'Validated', 'var(--gold)'],
  ['dispatched', 'Dispatched', 'var(--slate)'],
  ['responding', 'Responding', 'var(--processing)'],
  ['closure_review', 'Closure review', 'var(--slate)'],
  ['closed', 'Closed', 'var(--green)'],
];
const LEVEL_WORD: Record<string, string> = { danger: 'Danger', warning: 'Warning', info: 'Info' };
const LEVEL_TAG: Record<string, string> = { danger: 'tone-rose', warning: 'tone-gold', info: 'tone-blue' };

export const BASE = '/sakuna/disasters';
/** "2026-09-24" → "24 Sep 2026". */
export const day = (iso: string | null) => fmtDate(iso);
/** Who sees a disaster's imported evacuee lists (the server also wants View there, for the whole municipality). */
const EVACUEE_LIST_SUBS = ['evacuee-monitoring', 'damage-and-needs', 'reports-and-executive'];
/** Who the Evacuation tab has something for: today's center figures and the links to the center pages. */
const EVACUATION_SUBS = ['evacuation-centres', 'centre-profiles', 'centre-readiness', 'evacuee-monitoring'];
/** The whole municipality (Super Admin or LGU scope): past evacuee lists are shown only at this scope. */
export const wholeMunicipality = (p: { superAdmin?: boolean; scope?: unknown }) => !!p.superAdmin || p.scope === 'lgu';
/**
 * A disaster's one row of tabs (owner, 1 Dec 2026): Response first, then SitReps and Evacuation (the disaster page's own
 * tabs, `?tab=`), its Affected people, Evacuee lists and Centre teams pages, then today's pages the person can open
 * (Sakuna steps 2 and 4). Incidents opens the reports linked to it (step 6). SitReps shows for those who see them.
 */
export function disasterViews(
  id: string,
  opens: (slug: string) => boolean,
  incidents: number | null = null,
  sitreps = opens('reports-and-executive'),
  municipal = true,
  casualties = false,
): BoardTab[] {
  const page = BASE + '/' + id;
  const v: BoardTab[] = [{ label: 'Response', link: page, value: 'response' }];
  if (sitreps) v.push({ label: 'SitReps', link: page, query: { tab: 'sitreps' }, value: 'sitreps' });
  if (opens('damage-and-needs')) v.push({ label: 'Affected people', link: page + '/affected', value: 'affected' });
  if (casualties) v.push({ label: 'Dead, injured, missing', link: page + '/casualties', value: 'casualties' });
  if (EVACUATION_SUBS.some(opens)) v.push({ label: 'Evacuation', link: page, query: { tab: 'evacuation' }, value: 'evacuation' });
  if (municipal && EVACUEE_LIST_SUBS.some(opens)) v.push({ label: 'Evacuee lists', link: page + '/evacuee-lists', value: 'evacuee-lists' });
  v.push({ label: 'Center teams', link: page + '/teams', value: 'teams' });
  if (opens('relief-and-logistics'))
    v.push({ label: 'Relief', link: '/sakuna/relief-and-logistics/operations', ...(id ? { query: { event: id } } : {}) });
  if (opens('damage-and-needs'))
    v.push({ label: 'Damage & needs', link: '/sakuna/damage-and-needs', ...(id ? { query: { event: id } } : {}) });
  if (opens('incident-reports') || opens('command-and-response'))
    v.push({ label: 'Incidents', link: '/sakuna/incident-reports', count: incidents, ...(id ? { query: { event: id } } : {}) });
  if (opens('reports-and-executive'))
    v.push({ label: 'Reports', link: '/sakuna/reports-and-executive', ...(id ? { query: { event: id } } : {}) });
  return v;
}
/** A button under a final report: open the one made, or make it. */
type FinalLink = { link: unknown[] | string; query: Record<string, string>; label: string };
/** One press of Generate SitRep: the disaster and the request sent, kept until the server answers it. */
type SitrepTry = { disaster: string; body: { client_uuid: string; last_number?: number } };
/** The server's no to an end date, said under its box; null for any other refusal (server rules of 25 Dec 2026). */
export function endRefusal(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  if (e.code === 'INVALID_END_DATE') return describeError(e);
  if (e.code !== 'RECORDS_AFTER_END') return null;
  const d = (e.details ?? {}) as { latest?: string; records?: { damage_reports?: number; sitreps?: number } },
    n = (v: number | undefined, one: string, many: string) => (v ? v + ' ' + (v === 1 ? one : many) : ''),
    what = [n(d.records?.damage_reports, 'damage report', 'damage reports'), n(d.records?.sitreps, 'SitRep', 'SitReps')]
      .filter(Boolean)
      .join(' and ');
  return d.latest && what
    ? `It has ${what} up to ${day(d.latest)}, after this end date. Give ${day(d.latest)} or a later day.`
    : describeError(e);
}
/** The start form's fields, for a VALIDATION_FAILED that names one. */
const FORM_LABELS = { ...DISASTER_START_LABELS, '/state': 'State' } as const;
export const shown = (v: number | null | undefined) => (v === null || v === undefined ? '–' : num(v));
/** DR-1: an empty start form: no kind chosen, Active, started today. */
const blankDraft = (today: string) => ({ client_uuid: '', state: 'active' as 'active' | 'monitoring', ...blankDisasterStart(today) });

/**
 * Sakuna step 2 (Kim, 19 Nov 2026; Sakuna restructure Option A, mockups A1 and A2):
 * - `/sakuna/disasters`: every disaster. Active and monitoring ones as cards with their figures, completed ones in a
 *   table. Staff who may manage disasters start one here.
 * - `/sakuna/disasters/:id`: one disaster's Overview: its figures, where the damage and incidents are, and its signal
 *   level and state. The other tabs open today's pages for evacuation, relief, damage, incidents and reports.
 * Figures are the server's, counted only for the pages and barangays the person can see.
 */
@Component({
  selector: 'app-disasters',
  imports: [
    WhoCanNote,
    PageFrame,
    BoardTabs,
    RouterLink,
    ChipRow,
    Icon,
    ListState,
    KpiCard,
    IncidentMap,
    Pager,
    DisasterStartFields,
    NotHere,
  ],
  template: `
    @if (!id()) {
      <app-page-frame [tab]="tab" active="disasters" title="Disasters" [board]="true" [live]="true" icon="alert" [figures]="dashFigures()" [desc]="dashDesc">
        @if (canManage()) { <button inBanner type="button" id="dz-start-btn" class="btn light" (click)="openForm()" [attr.aria-expanded]="formOpen()" aria-controls="dz-form"><app-icon name="plus" [size]="16" />Start a disaster record</button> }
        @if (canImport()) { <a inBanner class="btn light" routerLink="/sakuna/imports">Import past records</a> }
      </app-page-frame>
      <!-- N5: a link that asks to start one, opened by someone who can't, says who can. -->
      @if (askedToStart() && !canManage()) { <p class="bnote" role="status">You can’t start a disaster record with your access. The MDRRMO head, or staff who manage disasters, can start one.</p> }
      @if (started(); as d) { <p class="did-note info" role="status">The disaster record for {{ d.name }} is saved, but the next page didn’t open. Don’t start it again. <a [routerLink]="[base, d.id]">Open {{ d.name }}</a> to go on.</p> }
      @if (formOpen()) {
        <!-- Test matrix C7.2: novalidate, so an empty Name gets the page's red line, not the browser's pop-up. -->
        <form id="dz-form" class="bcard form rise" novalidate (submit)="$event.preventDefault(); create()" aria-labelledby="dz-form-h">
          <div class="bhead"><h2 id="dz-form-h">Start a disaster record</h2></div>
          <div class="fgrid">
            <!-- DR-1: the same Name, Kind (required, nothing chosen first), Signal level and Started on as Damage & needs and Relief. -->
            <app-disaster-start-fields prefix="dz" [value]="draft()" (valueChange)="setStart($event)" [tried]="tried()" [disabled]="saving()" />
            <div class="field states" role="radiogroup" aria-labelledby="dz-state-l"><span id="dz-state-l">State</span>
              <span class="opts">
                <label class="check"><input type="radio" name="dz-state" value="active" [checked]="draft().state === 'active'" (change)="set('state', 'active')" />Active</label>
                <label class="check"><input type="radio" name="dz-state" value="monitoring" [checked]="draft().state === 'monitoring'" (change)="set('state', 'monitoring')" />Monitoring</label>
              </span>
            </div>
          </div>
          @if (formError()) { <p class="note bad" role="alert">{{ formError() }}</p> }
          <div class="bfoot"><button type="button" class="btn" (click)="cancelForm()">Cancel</button><button type="submit" class="btn primary" [disabled]="saving()">Start disaster record</button></div>
        </form>
      }
      <app-list-state [loading]="busy()" [error]="error()" [count]="items().length" what="disasters" empty="No disasters are recorded yet." (retry)="load()" />
      <!-- Designer (9 Dec 2026): with many disasters, find one by name and show one state at a time; cards and the
           completed table come a page at a time, so the page stays about one scroll however many there are. -->
      @if (items().length) {
        <section class="bcard dtools" aria-label="Find a disaster">
          <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Find a disaster by name</span>
            <input type="search" placeholder="Find a disaster by name" [value]="q()" (input)="find($any($event.target).value)" /></label>
          <div class="segbar" appChipRow role="group" aria-label="Show">
            @for (o of showOptions(); track o.key) {
              <button type="button" [class.on]="show() === o.key" [attr.aria-pressed]="show() === o.key" (click)="pick(o.key)">{{ o.label }} <span class="n">{{ o.n }}</span></button>
            }
          </div>
        </section>
        @if (!openShown().length && !doneShown().length) {
          <p class="bnote" role="status">{{ noneLine() }} @if (show() !== 'all') { <button type="button" class="btn small" (click)="pick('all')">Show all disasters</button> }</p>
        }
      }
      @if (openShown().length) {
        <!-- Designer (9 Dec 2026): one row per open disaster, every figure in its own column, so many disasters stay
             easy to scan and compare. On a phone each row becomes a small card (table.as-cards). -->
        <section class="bcard rise" aria-labelledby="dz-open-h">
          <div class="bhead"><h2 id="dz-open-h">Open disasters</h2>@if (openShown().length <= 10) { <span class="bnote">{{ openShown().length }}</span> }<app-pager [total]="openShown().length" [size]="10" [(page)]="openPage" label="Pages of open disasters" /></div>
          <div class="scroll-x fit" tabindex="0" role="region" aria-label="Open disasters; scroll sideways if needed"><table class="as-cards wide dtable"><caption class="sr-only">Active and monitoring disasters</caption>
            <thead><tr><th scope="col">Disaster</th><th scope="col">Status</th><th scope="col" class="num">Open incidents</th><th scope="col">Damage reports</th><th scope="col">Affected</th><th scope="col">SitRep</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>@for (i of openPaged().rows; track i.disaster.id) {
              <tr class="drow">
                <th scope="row"><a class="dname" [routerLink]="[base, i.disaster.id]">{{ i.disaster.name }}</a><span class="dmeta">{{ hazardLabel[i.disaster.hazard] }} · started {{ day(i.disaster.started_on) }}</span></th>
                <td data-label="Status"><span class="tags"><span [class]="'tag tone-' + stateTone[i.disaster.state]">{{ stateLabel[i.disaster.state] }}</span>@if (showsLevel(i.disaster)) { <span [class]="'tag ' + levelTone(i.disaster.level)">{{ levelLabel[i.disaster.level] }}</span> }</span></td>
                <td data-label="Open incidents" class="num"><span [class.nc]="i.figures.incidents?.open == null">{{ counted(i.figures.incidents?.open, !!i.figures.incidents) }}</span></td>
                <td data-label="Damage reports">@if (i.figures.damage; as dm) { <b class="fig">{{ dm.validated }} of {{ dm.assessments }}</b><span class="dmeta">validated</span> } @else { <span class="nc">{{ notInAccess }}</span> }</td>
                <td data-label="Affected">
                  @if (affected(i); as a) { <span>{{ a }}</span> } @else { <span class="nc">{{ counted(null, !!i.figures.damage) }}</span> }
                  @if (onLists(i); as ev) { <span class="dmeta recorded"><a [routerLink]="[base, i.disaster.id, 'evacuee-lists']">{{ familiesText(ev.families) }} · {{ peopleText(ev.people) }}</a> on imported evacuee lists</span> }
                </td>
                <td data-label="SitRep">
                  @if (i.sitrep?.next_due_at; as due) {
                    <span [class]="'due ' + (late(i.sitrep) ? 'late' : '')">{{ late(i.sitrep) ? cap(lateLine(due)) : 'Due ' + until(due) }}</span>
                    <span class="dmeta">{{ late(i.sitrep) ? '' : 'at ' + short(due) + ' · ' }}every {{ hours(i.sitrep!.every_hours) }}</span>
                  } @else { <span class="nc">None due</span> }
                </td>
                <td class="go"><a class="btn small" [routerLink]="[base, i.disaster.id]" [attr.aria-label]="'Open ' + i.disaster.name">Open</a></td>
              </tr>
            }</tbody>
          </table></div>
        </section>
      }
      @if (doneShown().length) {
        <section class="bcard rise" aria-labelledby="dz-done-h">
          <div class="bhead"><h2 id="dz-done-h">Completed disasters</h2>@if (doneShown().length <= 10) { <span class="bnote">{{ doneShown().length }}@if (q().trim()) { of {{ done().length }} }</span> }<app-pager [total]="doneShown().length" [size]="10" [(page)]="donePage" label="Pages of completed disasters" /></div>
          <!-- FI-57 (24 Dec 2026): below 60rem each disaster is a short card (styles.css, table.as-cards.wide). -->
          <div class="scroll-x" tabindex="0" aria-label="Completed disasters; scroll sideways if needed"><table class="as-cards wide"><caption class="sr-only">Completed disasters</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Dates</th><th scope="col" class="num">Families affected</th>@if (listsShown()) { <th scope="col" class="num">Families on imported evacuee lists</th> }<th scope="col" class="num">Incidents</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>@for (i of donePaged().rows; track i.disaster.id) {
              <tr><td>{{ i.disaster.name }}</td><td data-label="Dates">{{ day(i.disaster.started_on) }} to {{ day(i.disaster.ended_on) }}</td>
                <td class="num" data-label="Families affected">{{ shown(i.figures.damage?.families) }}</td>
                @if (listsShown()) { <td class="num" data-label="Families on imported evacuee lists">@if (onLists(i); as ev) { <a [routerLink]="[base, i.disaster.id, 'evacuee-lists']">{{ shown(ev.families) }}</a> } @else { {{ shown(i.figures.evacuees_recorded?.families) }} }</td> }
                <td class="num" data-label="Incidents">{{ shown(i.figures.incidents?.total) }}</td>
                <td><a [routerLink]="[base, i.disaster.id]" [attr.aria-label]="'Open ' + i.disaster.name">Open</a></td></tr>
            }</tbody>
          </table></div>
        </section>
      }
      @if (schedule(); as sc) {
        <section class="bcard rise schedc" aria-labelledby="dz-sched-h">
          <div class="bhead"><div><h2 id="dz-sched-h">SitRep schedule</h2><p class="bnote">How often a situation report is due while a disaster is open</p></div></div>
          <form class="sched" (submit)="$event.preventDefault(); saveSchedule()">
            @for (t of tiers; track t) {
              <label class="field">{{ tierLabel[t] }}@if (canSetSchedule()) {<span class="req-mark" aria-hidden="true">*</span>}
                <span class="hrs"><input [id]="'dz-h-' + t" type="number" min="1" max="48" step="1" [disabled]="!canSetSchedule()" [attr.aria-required]="canSetSchedule()" [attr.aria-invalid]="!okHours(hoursDraft()[t]) || null" [attr.aria-describedby]="canSetSchedule() && !okHours(hoursDraft()[t]) ? 'dz-h-err-' + t : null" [value]="hoursDraft()[t]" (input)="setHours(t, $any($event.target).value)" /><span>{{ hoursDraft()[t] === 1 ? 'hour' : 'hours' }}</span></span>
                @if (canSetSchedule() && !okHours(hoursDraft()[t])) { <span class="ferr" [id]="'dz-h-err-' + t" role="status">A whole number of hours, from 1 to 48.</span> }
              </label>
            }
            @if (canSetSchedule()) { <button type="submit" class="btn primary" [disabled]="saving() || !scheduleChanged() || !scheduleValid()">Save schedule</button> }
          </form>
          @if (scheduleError()) { <p class="note bad" role="alert">{{ scheduleError() }}</p> }
          @if (!canSetSchedule()) { <p class="bnote">The MDRRMO head and the Super Admin set these.</p> }
        </section>
      } @else if (scheduleUnread() && !error()) {
        <section class="bcard rise" aria-labelledby="dz-sched-h">
          <div class="bhead"><div><h2 id="dz-sched-h">SitRep schedule</h2><p class="bnote" role="status">The hours couldn’t be read just now.</p></div>
            <button type="button" class="btn small" [disabled]="scheduleReading()" (click)="scheduleAgain()">Try again</button></div>
        </section>
      }
    } @else {
      @if (item(); as it) {
        <app-page-frame [tab]="tab" active="disasters" [title]="it.disaster.name" [board]="true" [live]="true" icon="alert" [figures]="figures()" [desc]="desc()">
          <!-- FI-18 (24 Dec 2026): the Mayor's one page, from what this page reads. -->
          <button inBanner type="button" class="btn light" [disabled]="printing()" (click)="printSituation()"><app-icon name="print" [size]="16" />{{ printing() ? 'Preparing the page…' : 'Print situation now' }}</button>
        </app-page-frame>
        <!-- Board 6 (owner, 30 Nov and 1 Dec 2026): one row of tabs, Response first; ?tab= keeps this page's own tab. -->
        <app-board-tabs label="Disaster views" [tabs]="views()" [selected]="part()" />
        @switch (part()) {
          @case ('response') {
            @if (respCards().length) {
            <section class="cards4 kpirow" aria-label="Key figures for this disaster">
              @for (c of respCards(); track c.label) {
                <app-kpi-card class="fig" [label]="c.label" [icon]="c.icon" [tone]="c.tone" [value]="c.value" [say]="c.say" [note]="c.note" [chart]="false" [side]="!!c.side.length" [link]="c.link" [query]="c.query">
                  <span kpiSide class="kb"><span>Where</span>@for (x of c.side; track x.name) { <span class="kr"><span class="kn">{{ x.name }}</span><b>{{ x.n }}</b></span> }</span>
                </app-kpi-card>
              }
            </section>
            }
            <!-- 28 Dec 2026: without one place to show there is no empty map; the pipeline takes the row. Without access to the
                 reports neither is shown: the incidents card below says it once. -->
            @if (seesIncidents()) {
            <div class="rgrid" [class.one]="noPlaces()">
              @if (!noPlaces()) {
              <section class="bcard rise d1" aria-labelledby="dz-map-h">
                <div class="bhead"><h2 id="dz-map-h">Incidents during this disaster</h2></div>
                @if (incError()) { <p class="bempty" role="alert">{{ incError() }} <button type="button" class="btn small" (click)="loadIncidents()">Try again</button></p> }
                @else {
                  <app-incident-map [name]="'Map of incidents linked to ' + it.disaster.name" [pins]="mapPins()" emptyText="No linked incident has a location.">
                    <span>{{ mapLine() }}</span>
                    <label mapTools class="chk"><input type="checkbox" [checked]="showClosed()" (change)="showClosed.set($any($event.target).checked)" />Show closed</label>
                  </app-incident-map>
                }
              </section>
              }
              <section class="bcard rise d1" aria-labelledby="dz-pipe-h">
                <div class="bhead"><h2 id="dz-pipe-h">Response pipeline</h2>@if (sosCount()) { <span class="tag tone-rose">{{ sosCount() }} SOS</span> }</div>
                @if (incRows(); as rows) {
                  <ul class="bars fill">@for (p of pipeline(); track p.key) {
                    <li><span class="bn">{{ p.label }}</span><span class="track" aria-hidden="true"><i [style.width.%]="p.pct" [style.background]="p.tone"></i></span><span class="bv">{{ p.value }}</span></li>
                  }</ul>
                  @if (incMore()) { <p class="bnote">Counted from the newest {{ rows.length }} linked reports.</p> }
                  @if (noPlaces() && rows.length) { <p class="bnote">No linked incident has a location, so there is no map.</p> }
                } @else if (!incError()) { <p class="bempty" role="status">Loading the reports…</p> }
              </section>
            </div>
            }
            <!-- 28 Dec 2026: each of these three across the page. One or two advisories beside five incidents left half a card empty. -->
              <section class="bcard rise d2" aria-labelledby="dz-inc-h">
                <div class="bhead"><div><h2 id="dz-inc-h">Incidents linked to this disaster</h2><p class="bnote">Newest first</p></div>
                  @if (canLink()) { <a class="btn small" routerLink="/sakuna/incident-reports" [queryParams]="{ event: 'none', link_to: it.disaster.id }">Link an incident</a> }</div>
                @if (it.figures.incidents; as inc) {
                  @if (linked().length) {
                    <div class="scroll-x"><table class="blist q as-cards"><caption class="sr-only">Incidents linked to this disaster</caption>
                      <thead><tr><th>Reference</th><th>Type</th><th>Barangay</th><th>Phase</th><th class="r">Updated</th></tr></thead>
                      <tbody>@for (x of linked(); track x.kind + x.id) {
                        <tr><td><a [routerLink]="route(x)">{{ x.ref }}</a></td><td data-label="Type">{{ typeWords(x.type) }}</td><td data-label="Barangay">{{ x.barangay || 'Not recorded' }}</td>
                          <td data-label="Phase"><span [class]="'tag ' + phasePill(x)">{{ phaseOf(x) }}</span></td><td class="r bnote" data-label="Updated">{{ ago(x.updated_at) }} ago</td></tr>
                      }</tbody>
                    </table></div>
                  } @else if (incRows()) { <p class="bempty">No incident reports are linked to this disaster yet.</p> }
                  @else if (!seesIncidents()) { <p class="bempty" role="status">{{ needsReports }}</p> }
                  @if (byBarangay() && inc.by_barangay.length) {
                    <ul id="dz-brgy" class="rows" aria-label="Incidents by barangay">@for (b of inc.by_barangay; track b.barangay) {
                      <li><span class="bn">{{ b.barangay }}</span><span class="bv">{{ b.open }} open · {{ b.total }} in all</span></li>
                    }</ul>
                  }
                  <!-- 25 Dec 2026: both on one line at the card's bottom, not two short lines beside an empty half. -->
                  <div class="acts foot">
                    @if (inc.by_barangay.length) { <button type="button" class="btn small" aria-controls="dz-brgy" [attr.aria-expanded]="byBarangay()" (click)="byBarangay.set(!byBarangay())">{{ byBarangay() ? 'Hide incidents by barangay' : 'Show incidents by barangay' }}</button> }
                    @if (canIncidents()) { <a class="more" routerLink="/sakuna/incident-reports" [queryParams]="{ event: it.disaster.id }">See all {{ inc.total }} in Incident reports</a> }
                  </div>
                } @else { <p class="bempty">{{ needsReports }}</p> }
              </section>
              <section class="bcard rise d2 advc" aria-labelledby="dz-adv-h">
                <h2 id="dz-adv-h">{{ advLinked() ? 'Advisories for this disaster' : 'Advisories in effect' }}</h2>
                @if (advState() === 'ok' && !advLinked()) { <p class="bnote">Advisories aren’t linked to a disaster yet; these are all the advisories in effect now{{ ownArea() ? ' that you are given' : '' }}.</p> }
                @if (advList().length && ownArea()) { <p class="bnote">{{ leftOut(ownArea()) }}</p> }
                @if (!canAdvisories()) { <p class="bempty">Advisories need Advisories &amp; alerts access.</p> }
                @else if (advState() === 'latest') { <p class="bempty" role="status">Advisories for a disaster need the latest server.</p> }
                @else if (advState() === 'error') { <p class="bempty" role="alert">{{ advError() }}</p> }
                @else if (advList().length) {
                  <ul class="advs">@for (a of advList(); track a.id) {
                    <li><a [routerLink]="['/sakuna/advisories-and-alerts/review', a.id]"><span class="t">{{ a.title }}</span><span class="s"><span [class]="'tag ' + a.tone">{{ a.level }}</span> Published {{ short(a.published_at) }}</span>@if (a.outdated) { <span class="o">{{ a.outdated }}. Publish a new one, then withdraw this one.</span> }</a></li>
                  }</ul>
                } @else if (advState() === 'ok') { <p class="bempty">{{ noAdvisory() }}</p> }
                @if (canPublish()) { <a class="btn small" routerLink="/sakuna/advisories-and-alerts/compose" [queryParams]="{ disaster: it.disaster.name, event: it.disaster.id }">Publish an advisory</a> }
              </section>
              <section class="bcard state rise d3" [class.read]="!canManage()" aria-labelledby="dz-state-h">
                <h2 id="dz-state-h" tabindex="-1">{{ showsLevel(it.disaster) ? 'Signal level and state' : 'Kind and state' }}</h2>
                <p class="tags">@if (showsLevel(it.disaster)) { <span [class]="'tag ' + levelTone(it.disaster.level)">{{ levelLabel[it.disaster.level] }}</span> }<span [class]="'tag tone-' + stateTone[it.disaster.state]">{{ stateLabel[it.disaster.state] }}</span></p>
                <p class="bnote">{{ hazardLabel[it.disaster.hazard] }} · started {{ day(it.disaster.started_on) }}@if (it.disaster.ended_on) { · ended {{ day(it.disaster.ended_on) }}}@if (it.disaster.source) { · source: {{ it.disaster.source }}}</p>
                @if (ends.before(it.disaster); as was) { <p class="bnote">It had ended on {{ day(was) }} before it was opened again.</p> }
                @if (!canManage()) {
                  <app-who-can tab="sakuna" item="Reports & executive" action="Manage disasters" lead="Is the state or the signal level wrong?" verb="change it" orElse="the MDRRMO head or a Super Admin" />
                } @else {
                  <!-- L2 (25 Dec 2026): a finished record keeps its kind and signal level; they could be changed at once, without asking. -->
                  @if (it.disaster.state === 'completed') { <p class="bnote kept">{{ showsLevel(it.disaster) ? 'Its kind and signal level stay as they were when it was completed. Mark it as active to change them.' : 'Its kind stays as it was when it was completed. Mark it as active to change it.' }}</p> } @else {
                  <div class="kl">
                    <label class="field">Kind<select id="dz-hazard-edit" [disabled]="saving()" (change)="change({ hazard: $any($event.target).value })">@for (h of hazards; track h) { <option [value]="h" [selected]="h === it.disaster.hazard">{{ hazardLabel[h] }}</option> }</select></label>
                    @if (showsLevel(it.disaster)) { <label class="field">Change signal level<select id="dz-level-edit" [disabled]="saving()" (change)="change({ level: $any($event.target).value })">@for (l of levels; track l) { <option [value]="l" [selected]="l === it.disaster.level">{{ levelLabel[l] }}</option> }</select></label> }
                  </div> }
                  <div class="acts">
                    @if (it.disaster.state !== 'active' && !askBack()) { <button type="button" id="dz-to-active" class="btn" [disabled]="saving()" (click)="mark('active')">Mark as active</button> }
                    @if (it.disaster.state !== 'monitoring' && !askBack()) { <button type="button" id="dz-to-monitoring" class="btn" [disabled]="saving()" (click)="mark('monitoring')">Mark as monitoring</button> }
                    @if (it.disaster.state !== 'completed' && !askDone()) { <button type="button" id="dz-done-btn" class="btn" [disabled]="saving()" (click)="ask()">Mark as completed</button> }
                  </div>
                  @if (askBack() && it.disaster.state === 'completed') {
                    <div class="note warn confirm" role="group" aria-labelledby="dz-back-q" (keydown.escape)="keepCompleted()">
                      <p id="dz-back-q" tabindex="-1">Open {{ it.disaster.name }} again and mark it as {{ askBack() }}?@if (it.disaster.ended_on) { It is completed and ended on <b>{{ day(it.disaster.ended_on) }}</b>. That end date is taken off while it is open. }</p>
                      <p class="bnote">It goes back to the open disasters and the sidebar, and SitReps fall due for it again. SitReps and reports already saved stay as they are.</p>
                      <p class="bnote">The final reports to file leave this page. When you complete it again, their due dates count from the end date you give then@if (it.disaster.ended_on) {; {{ day(it.disaster.ended_on) }} is filled in for you}.</p>
                      <div class="acts"><button type="button" class="btn" [disabled]="saving()" (click)="keepCompleted()">Keep it completed</button><button type="button" class="btn primary" [disabled]="saving()" (click)="change({ state: askBack()! })">Yes, mark as {{ askBack() }}</button></div>
                    </div>
                  }
                  @if (askDone() && it.disaster.state !== 'completed') {
                    <div class="note warn confirm" role="group" aria-labelledby="dz-done-q" (keydown.escape)="keepOpen()">
                      <p id="dz-done-q" tabindex="-1">Mark {{ it.disaster.name }} as completed? It leaves the open disasters and the sidebar, and no more SitReps fall due for it.</p>
                      <!-- FI-21 (24 Dec 2026): what is still open, each a link to its list; completing anyway stays possible. -->
                      @if (checking()) { <p class="bnote" role="status">Checking what is still open…</p> }
                      @else {
                        @if (stillOpen().length) {
                          <ul class="left" aria-label="Still open">@for (o of stillOpen(); track o.key) {
                            <li>@if (o.link) { <a [routerLink]="o.link" [queryParams]="o.query">{{ o.text }}</a> } @else { {{ o.text }} }</li>
                          }</ul>
                          @for (h of openHow(); track h) { <p class="bnote">{{ h }}</p> }
                        } @else if (!uncheckedLine()) { <p class="bnote">Nothing you can see is still open.</p> }
                        @if (uncheckedLine(); as u) { <p class="bnote" role="alert">{{ u }} <button type="button" class="btn small" (click)="checkAgain()">Try again</button></p> }
                        @if (ownRelief()) { <p class="bnote">Relief operations of other offices aren’t listed here.</p> }
                      }
                      <!-- Matrix S S2.82: the final reports and their due dates are said while deciding, not only after. -->
                      <!-- L3 (25 Dec 2026): the day it ended can be given; an earlier end date is filled in again. -->
                      <label class="field">Ended on<span class="req-mark" aria-hidden="true">*</span><input id="dz-ended" type="date" aria-required="true" [min]="it.disaster.started_on" [max]="today()" [disabled]="saving()" [value]="endDraft()" [attr.aria-invalid]="!!endError() || null" [attr.aria-describedby]="endError() ? 'dz-ended-err' : null" (input)="setEnd($any($event.target).value)" /></label>
                      @if (endError()) { <p class="ferr" id="dz-ended-err" role="alert">{{ endError() }}</p> }
                      <p class="bnote" id="dz-done-finals">{{ finalsAhead() }}</p>
                      <div class="acts"><button type="button" class="btn" [disabled]="saving()" (click)="keepOpen()">Keep it open</button><button type="button" class="btn primary" [disabled]="saving()" (click)="complete()">Yes, mark as completed</button></div>
                    </div>
                  }
                  @if (formError()) { <p class="note bad" role="alert">{{ formError() }}</p> }
                }
              </section>
              <!-- DR-74 (24 Dec 2026): a completed disaster lists the reports still to file, each with its due date and the
                   way to make it for those who can. The dates count from the day it was completed (core/final-reports.ts). -->
              @if (it.disaster.state === 'completed' && it.disaster.ended_on) {
                <section class="bcard finals rise d3" id="dz-finals" tabindex="-1" aria-labelledby="dz-finals-h">
                  <h2 id="dz-finals-h">Final reports to file</h2>
                  @if (addedAfterDue(it.disaster.ended_on, it.disaster.created_at)) {
                    <p class="bnote">This disaster was added here on {{ day(it.disaster.created_at) }}, after its final reports were due, so none is asked for.@if (seesReports()) { If one is still needed, <a routerLink="/sakuna/reports-and-executive/library" [queryParams]="{ event: it.disaster.id }">make it in Reports</a>. }</p>
                  } @else {
                  <ul class="flist">@for (f of finals(); track f.key) {
                    <li>
                      <div class="fh"><b>{{ f.title }}</b>@if (f.made) { <span class="tag tone-green">Made: {{ f.made }}</span> } @else if (f.check) { <span class="tag tone-gold">Check {{ f.check }}</span> } @else { <span [class]="'tag ' + (f.due && f.due < today() && saved()?.state === 'read' ? 'tone-rose' : 'tone-gold')">{{ f.due ? (f.due < today() ? 'Was due ' : 'Due ') + day(f.due) : 'Make it now' }}</span> }</div>
                      <span class="bnote">To {{ f.to }}{{ f.made && f.due ? ', by ' + day(f.due) : '' }}. {{ f.basis }}</span>
                      @if (finalLinks(f, it); as ls) { @if (ls.length) { <div class="fa">@for (l of ls; track l.label) { <a class="btn small" [routerLink]="l.link" [queryParams]="l.query">{{ l.label }}</a> }</div> } }
                    </li>
                  }</ul>
                  @if (savedSay(); as s) { <p class="bnote" role="status">{{ s }} @if (saved()?.state === 'failed') { <button type="button" class="btn small" (click)="loadSaved()">Try again</button> }</p> }
                  }
                </section>
              }
          }
          @case ('sitreps') {
            <div class="col">
              <div class="col">
                @if (it.sitrep; as sr) {
                  <section class="bcard rise d1 srs" aria-labelledby="dz-sr-h">
                    <div class="bhead"><div><h2 id="dz-sr-h">SitReps</h2><p class="bnote">@if (sr.every_hours) { Due every {{ hours(sr.every_hours) }} · {{ showsLevel(it.disaster) ? levelLabel[it.disaster.level] : hazardLabel[it.disaster.hazard] }}{{ it.disaster.state === 'monitoring' ? ' (monitoring)' : '' }} } @else if (it.disaster.state === 'completed') { None due: this disaster is completed. A final SitRep saves its figures at the close. } @else { None due }</p></div>
                      @if (canMake()) { <button type="button" class="btn primary" [disabled]="saving()" (click)="makeSitrep()">{{ sitrepUnsure() ? 'Check and generate' : it.disaster.state === 'completed' ? 'Generate final SitRep' : 'Generate SitRep' }}</button> }</div>
                    @if (sr.next_due_at; as due) {
                      <p [class]="'due big ' + (late(sr) ? 'late' : '')" role="status">{{ late(sr) ? 'Overdue: SitRep ' + (sr.count + 1) + ' ' + lateSentence(due) : 'SitRep ' + (sr.count + 1) + ' is due ' + until(due) + ', at ' + short(due) }}</p>
                      @if (!canMake()) { <app-who-can tab="sakuna" item="Reports & executive" action="Generate reports" lead="You can’t make a SitRep yourself." verb="make it" orElse="the MDRRMO" /> }
                    }
                    @if (sr.reports.length) {
                      <ol class="timeline">@for (r of sr.reports; track r.id) {
                        <li>@if (r.kind === 'sitrep') { <a [routerLink]="[base, it.disaster.id, 'sitreps', r.id]">SitRep {{ r.number }}</a> } @else { <a routerLink="/sakuna/reports-and-executive/library" [queryParams]="{ snapshot: r.id }">SitRep {{ r.number }}</a> }<span>{{ (r.kind === 'report' ? 'Incidents report · ' : '') + short(r.created_at) }}</span></li>
                      }</ol>
                    } @else { <p class="bempty">{{ sr.count ? 'No SitRep you can open is filed for this disaster yet.' : 'No SitRep is filed for this disaster yet.' }}</p> }
                    @if (sitrepOther(); as o) { <p class="note warn" role="status">{{ o.text }} @if (o.id) { <a [routerLink]="[base, it.disaster.id, 'sitreps', o.id]">Open SitRep {{ o.number }}</a>, or press the button again to make one more. } @else { Press the button again to make one more. }</p> }
                    @if (sitrepError()) { <p class="note bad" role="alert">{{ sitrepError() }}</p> }
                    @if (notListed(sr) || (canGenerate() && it.disaster.state !== 'completed')) {
                      <p class="bnote">{{ notListed(sr) }} @if (canGenerate() && it.disaster.state !== 'completed') { A SitRep saves this disaster’s own figures now. For the incidents alone, <a routerLink="/sakuna/reports-and-executive/library" [queryParams]="{ make: 'situation', event: it.disaster.id, from: sr.last_at ?? it.disaster.created_at }">make an Incidents report</a>: it takes the next SitRep number too, and the time to the next one starts again. }</p>
                    }
                  </section>
                } @else { <p class="bempty">SitReps need Reports &amp; executive access.</p> }
              </div>
            </div>
          }
          @case ('evacuation') {
            <section class="bcard rise d1" aria-labelledby="dz-ev-h">
              <h2 id="dz-ev-h">People in evacuation centers</h2>
              <p class="bnote">{{ evacScope() }}</p>
              <!-- Connected modules (23 Dec 2026): today's figures here, not only links away. -->
              @if (evac(); as m) {
                <dl class="evnums">
                  <div><dt>{{ m.floor && m.people !== null ? 'People inside, at least' : 'People inside' }}</dt><dd>{{ evacFig(m.people) }}</dd></div>
                  <div><dt>Families</dt><dd>{{ evacFig(m.families) }}</dd></div>
                  <div><dt>Open centers</dt><dd>{{ evacFig(m.open) }}</dd></div>
                  <div><dt>Places left</dt><dd>{{ evacFig(m.left) }}</dd></div>
                </dl>
                @for (n of m.notes; track n) { <p class="bnote">{{ n }}</p> }
                @if (evacTop().length) {
                  <ul class="rows evtop" aria-label="Fullest centers">@for (c of evacTop(); track c.id) {
                    <li><span class="bn">{{ c.name }}</span><span class="bv">{{ c.present ?? 'Not counted' }}@if (c.capacity !== null) { of {{ c.capacity }} }</span></li>
                  }</ul>
                }
              } @else if (evacSay()) { <p class="bempty" role="status">{{ evacSay() }} @if (evacFailed()) { <button type="button" class="btn small" (click)="loadEvacuation()">Try again</button> }</p> }
              <!-- Live run H2.ADM.2 (25 Dec 2026): the center directory opens with Center profiles only. -->
              <div class="evfoot">
                @if (opens('centre-profiles')) { <a routerLink="/sakuna/evacuation-centres">See today’s counts in Evacuation centers</a> }
                @if (opens('evacuee-monitoring')) { <a routerLink="/sakuna/evacuee-monitoring">Open Evacuee monitoring</a> }
                @if (it.figures.evacuees_recorded; as ev) { @if (ev.families > 0 || ev.people > 0) {
                  <div class="evrec"><h2 class="sub">Evacuees on record</h2>
                  <p class="recorded"><a [routerLink]="[base, it.disaster.id, 'evacuee-lists']">{{ familiesText(ev.families) }} · {{ peopleText(ev.people) }}</a><span class="bnote"> on imported evacuee lists</span></p></div>
                } }
              </div>
            </section>
          }
        }
      } @else if (missing()) {
        <app-not-here what="disaster" why="There is no disaster record at this link." [to]="base" label="Back to disasters" />
      } @else {
        <app-page-frame [tab]="tab" active="disasters" title="Disaster" [board]="true" [live]="true" icon="alert" desc="" />
        <app-list-state [loading]="busy()" [error]="error()" [count]="0" what="disaster" empty="This disaster can’t be found." (retry)="load()" />
      }
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: var(--s-3); }
    .dtable th[scope='row'] { min-width: 14rem; font-weight: 400; } .dtable td, .dtable th { vertical-align: top; }
    .dname { display: block; color: var(--ink); font-weight: 600; text-decoration: none; } .dname:hover { text-decoration: underline; }
    .dmeta { display: block; margin-top: var(--s-0); font-size: var(--fs-xs); color: var(--muted); } .dmeta a { font-weight: 500; }
    .dtable .tags { display: flex; flex-wrap: wrap; gap: var(--s-1); } .dtable .fig { font-weight: 600; font-variant-numeric: tabular-nums; }
    .dtable .nc { color: var(--muted); font-size: var(--fs-sm); } .dtable .go { text-align: right; white-space: nowrap; }
    .dtable .due { display: inline-block; }
    .dtools { display: flex; flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-4); }
    .dtools .bsearch { flex: 1 1 18rem; } .dtools .bsearch input { min-height: var(--ctl); border-radius: var(--r-md); font-size: var(--fs-sm); }
    .dcard { display: flex; flex-direction: column; gap: var(--s-2); }
    .dcard .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .dcard h2 { font-size: var(--fs-lg); margin: 0; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .dcard h2 a { color: var(--ink); text-decoration: none; } .dcard h2 a:hover { text-decoration: underline; }
    .mini { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-2); margin: 0; }
    .mini div { background: var(--paper); border-radius: var(--r-md); padding: var(--s-2); min-width: 0; }
    .mini dt { font-size: var(--fs-2xs); color: var(--muted); } .mini dd { margin: 0; font-size: var(--fs-lg); font-weight: 600; font-variant-numeric: tabular-nums; }
    .mini dd.nc { font-size: var(--fs-sm); font-weight: 400; color: var(--muted); }
    /* The short fields share the row under the name, however many the kind asks for. */
    .form .fgrid { display: flex; flex-wrap: wrap; gap: var(--s-3); } .form .fgrid > .field { flex: 1 1 220px; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); font-weight: 500; color: var(--ink); min-width: 0; }
    .field input:not([type=radio]), .field select { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); font: inherit; font-weight: 400; color: var(--ink); width: 100%; }
    .check { display: inline-flex; align-items: center; gap: var(--s-2); font-weight: 400; }
    .check input { margin: 0; width: auto; min-height: 0; accent-color: var(--brand); }
    .states .opts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-4); min-height: var(--ctl); }
    .col { display: flex; flex-direction: column; gap: var(--s-4); min-width: 0; }
    .bars, .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .bars li { display: grid; grid-template-columns: minmax(0, 8rem) 1fr auto; gap: var(--s-2); align-items: center; font-size: var(--fs-sm); }
    .track { height: 10px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .track i { display: block; height: 100%; background: var(--brand); border-radius: var(--r-pill); }
    .bn { overflow-wrap: anywhere; } .bv { font-variant-numeric: tabular-nums; color: var(--ink); font-weight: 500; }
    .rows li { display: flex; justify-content: space-between; gap: var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
    .tags { display: flex; gap: var(--s-1); flex-wrap: wrap; margin: 0; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .bpanel h2.sub, .bcard h2.sub { margin-top: var(--s-3); font-size: var(--fs-md); }
    .cards4 { --kpi-h: 117.3px; }
    .kb { display: flex; flex-direction: column; gap: var(--s-0); font-size: var(--fs-2xs); color: var(--muted); }
    .kr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1); } .kn { overflow-wrap: anywhere; line-height: 1.2; }
    .kr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; }
    /* A narrow card has no room for the names beside its figure. */
    @media (max-width: 1279px) { .cards4 > app-kpi-card { container: kpi / inline-size; } .kb { display: none; } }
    /* No dead space: the cards in a row end level; the pipeline's bars spread down its card beside the taller map. */
    .rgrid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: var(--s-4); align-items: stretch; }
    .bars.fill { flex: 1; justify-content: space-evenly; }
    .rgrid > .bcard > a:last-child { margin-top: auto; }
    .acts.foot { align-items: center; justify-content: space-between; margin-top: auto; }
    .rgrid.one { grid-template-columns: minmax(0, 1fr); }
    @media (max-width: 920px), (min-width: 1001px) and (max-width: 1040px) { .rgrid { grid-template-columns: minmax(0, 1fr); } }
    /* Across the page the advisories' button stands beside their words, not under them, and the advisories beside each other. */
    .advc { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; align-items: center; column-gap: var(--s-4); }
    .advc > * { grid-column: 1; } .advc > :is(.advs, .bempty) { grid-column: 1 / -1; } .advc > .btn { grid-area: 1 / 2; }
    .chk { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); font-size: var(--fs-sm); color: var(--text); cursor: pointer; } .chk input { margin: 0; accent-color: var(--brand); }
    .state { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--s-2) var(--s-4); align-items: start; }
    .finals h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--ink); }
    .flist { list-style: none; margin: var(--s-2) 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--s-3); }
    .flist li { display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .flist .fh { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-1) var(--s-2); }
    .flist .fa { margin-top: auto; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .finals > .bnote { margin-top: var(--s-2); }
    .state > h2, .state > .tags, .state > .bnote { grid-column: 1; } .state > .kl, .state > .acts, .state > .note { grid-column: 2; }
    .state > .kl { grid-row: 1 / 3; align-self: end; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--s-2); } .state > .acts { grid-row: 3; } .state > .kept { grid-column: 2; grid-row: 1 / 3; align-self: end; }
    /* Whoever can't change it: the state on one line, then who can, across the card. */
    .state.read { display: flex; flex-flow: row wrap; align-items: center; } .state.read > h2, .state.read > app-who-can { flex: 1 1 100%; min-width: 0; }
    .bcard > .btn.small { align-self: flex-start; }
    .confirm { display: flex; flex-direction: column; gap: var(--s-2); } .confirm p { margin: 0; }
    .confirm .left { margin: 0; padding-left: var(--s-4); display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); }
    /* One column on a phone: the heading first, then its fields. */
    @media (max-width: 640px) { .state { grid-template-columns: minmax(0, 1fr); } .state > * { grid-area: auto / 1 !important; } .state > .acts .btn { flex: 1 1 10rem; justify-content: center; } }
    .q td { white-space: nowrap; } .q a { color: var(--ink); font-weight: 500; }

    .more { font-size: var(--fs-sm); font-weight: 500; align-self: flex-start; min-height: var(--ctl-sm); display: inline-flex; align-items: center; }
    .advs { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--s-2); }
    .advs li { padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .advs a { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-0) var(--s-3); color: inherit; text-decoration: none; } .advs .o { flex: 1 1 100%; } .advs a:hover .t { text-decoration: underline; }
    .advs .t { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); } .advs .s { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .advs .o { font-size: var(--fs-xs); color: var(--gold-800); }
    .evnums { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-3); margin: var(--s-3) 0; }
    /* 30 Dec 2026 (no dead space): each figure is a tile that uses its width, and the links stand side by side under them, with the imported lists at the end of their row. */
    .evnums div { display: flex; flex-direction: column; justify-content: space-between; gap: var(--s-1); padding: var(--s-3) var(--s-4); border-radius: var(--r-md); background: var(--paper); } .evnums dt { color: var(--slate); font-size: var(--fs-xs); }
    .evtop { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 0 var(--s-6); }
    .evfoot { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-2) var(--s-5); padding-top: var(--s-3); border-top: 1px solid var(--line); font-size: var(--fs-sm); } .evfoot:empty { display: none; }
    .evrec { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); margin-left: auto; } .evrec h2.sub { margin: 0; font-size: var(--fs-sm); }
    .evnums dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    @media (max-width: 700px) { .evnums { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .recorded { margin: 0; font-size: var(--fs-sm); } .recorded a { font-weight: 600; font-variant-numeric: tabular-nums; }
    td.num, th.num { font-variant-numeric: tabular-nums; }
    .due { margin: 0; font-size: var(--fs-xs); color: var(--gold-800); background: var(--gold-50); border-radius: var(--r-md); padding: var(--s-1) var(--s-2); }
    .due.late { color: var(--rose); background: var(--rose-50); font-weight: 600; }
    .due.big { font-size: var(--fs-sm); padding: var(--s-2) var(--s-3); }
    .timeline { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .timeline li { display: flex; flex-direction: column; gap: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); color: var(--muted); }
    .timeline a { font-weight: 600; color: var(--ink); }
    /* The SitReps card uses its width: how it stands and its note at the left, the SitReps made at the right. */
    @media (min-width: 640px) {
      .srs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--s-3) var(--s-4); }
      .srs > * { grid-column: 1; } .srs > .bhead, .srs > .note { grid-column: 1 / -1; }
      .srs > .timeline, .srs > .bempty { grid-area: 2 / 2 / span 2 / auto; align-content: start; }
      .srs:not(:has(> .due)) > .timeline, .srs:not(:has(> .due)) > .bempty { grid-row: 2; }
      /* A completed disaster has neither: its SitReps take the whole width, not the right half beside nothing. */
      .srs:not(:has(> .due)):not(:has(> .bnote)) > .timeline, .srs:not(:has(> .due)):not(:has(> .bnote)) > .bempty { grid-column: 1 / -1; }
    }
    /* Ella (27 Dec 2026): the title stands beside its fields, so the card has no blank half. */
    .schedc { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--s-3) var(--s-6); } .schedc > * { flex: 1 1 100%; } .schedc > .bhead { flex: 1 1 15rem; } .schedc > .sched { flex: 3 1 34rem; }
    .sched { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-3); }
    .sched .field { flex: 1 1 12rem; align-self: flex-start; }
    /* 28 Dec 2026: on a phone the hours stand beside their name, at the right edge; under it the card's right half stayed blank. */
    @media (max-width: 560px) { .sched .field { flex: 1 1 100%; flex-flow: row wrap; align-items: center; } .sched .hrs { margin-left: auto; } .sched .ferr, .sched .btn { flex: 1 1 100%; } }
    .hrs { display: flex; align-items: center; gap: var(--s-2); } .hrs input { max-width: 6rem; } .hrs span { font-weight: 400; color: var(--muted); }
    @media (max-width: 480px) { .mini { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
})
export class Disasters {
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly api = inject(DisastersApi);
  private readonly pinned = inject(PinnedDisasters);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly day = day;
  protected readonly shown = shown;
  /** Edge checks J1 and R2: the page follows the clock while it stays open (today, the start form, SitReps falling due). */
  private readonly clock = inject(Clock);
  private readonly serverClock = inject(ServerClock);
  /**
   * Today by the server's clock (live check, 26 Dec 2026): a computer two days ahead offered, and took, a start day the
   * server refuses. The same day is the latest a disaster can end. Until an answer said the time, it is the computer's day.
   */
  protected readonly today = computed(() => this.serverClock.today(this.clock.now()));
  /** Today at this moment, for a form that opens or is saved: the shared clock can be half a minute behind. */
  private todayNow() {
    this.clock.tick();
    return this.today();
  }
  protected readonly hazards = HAZARDS;
  protected readonly levels = LEVELS;
  protected readonly hazardLabel = HAZARD_LABEL;
  protected readonly levelLabel = LEVEL_LABEL;
  protected readonly stateLabel = DISASTER_STATE_LABEL;
  protected readonly stateTone = DISASTER_STATE_TONE;
  protected readonly levelTone = LEVEL_TONE;
  protected readonly showsLevel = showsLevel;

  protected readonly id = signal<string | null>(null);
  protected readonly items = signal<DisasterItem[]>([]);
  /** The list was read at least once. Before that "0 active disasters" is a guess (30 Dec 2026). */
  private readonly listRead = signal(false);
  protected readonly item = signal<DisasterItem | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** N1: the address leads to no disaster (none there, or an id that isn't one): a panel with the way back to the list. */
  protected readonly missing = signal(false);
  protected readonly saving = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly formError = signal('');
  /** DR-1: the shared start fields plus this page's own two: the key that keeps a resend from adding twice, and the state. */
  protected readonly draft = signal<DisasterStart & { client_uuid: string; state: 'active' | 'monitoring' }>(blankDraft(this.today()));
  private epoch = 0;

  protected readonly canManage = computed(() => canManageDisasters(this.access.current()));
  /** Historical imports: past disasters, incident reports and evacuee lists (Sakuna Import records). */
  protected readonly canImport = computed(() => canImportSakuna(this.access.current()));
  protected readonly canSetSchedule = computed(() => canSetSitrepSchedule(this.access.current()));
  protected readonly canGenerate = computed(() => canGenerateSitrep(this.access.current()));
  /** Sakuna step 5b: generate the disaster's own SitRep in one click (the server's canGenerateSitrep). */
  protected readonly canMake = computed(() => canMakeSitrep(this.access.current()));
  protected readonly sitrepError = signal('');
  /** The last Generate got no clear answer: the button checks with the same request. */
  protected readonly sitrepUnsure = signal(false);
  /** A SitRep someone else, or another tab, filed after this page was read. */
  protected readonly sitrepOther = signal<{ id: string | null; number: number | null; text: string } | null>(null);
  /** X2 (25 Dec 2026): the request still without an answer. Sent again as it was, it never makes a second SitRep. */
  private sitrepTry: SitrepTry | null = null;
  protected async makeSitrep() {
    const it = this.item();
    if (!it || this.saving()) return;
    const id = it.disaster.id;
    const req: SitrepTry =
      this.sitrepTry?.disaster === id
        ? this.sitrepTry
        : { disaster: id, body: { client_uuid: crypto.randomUUID(), last_number: it.sitrep?.count ?? 0 } };
    this.sitrepTry = req;
    this.saving.set(true);
    this.sitrepError.set('');
    this.sitrepOther.set(null);
    try {
      const s = await this.sendSitrep(req);
      if (!s) return;
      this.sitrepTry = null;
      this.sitrepUnsure.set(false);
      this.toasts.success('SitRep generated for ' + it.disaster.name + '.');
      // Its own step: the SitRep is made by now, so a page that doesn't open (weak line, new version) is not a failed save.
      if ((await this.router.navigate([BASE, id, 'sitreps', s.id]).catch(() => false)) || this.id() !== id) return;
      this.sitrepOther.set({ id: s.id, number: s.number, text: 'SitRep ' + s.number + ' is made and saved, but its page didn’t open.' });
      // The count and the list follow, so one more press makes the next one on purpose.
      this.item.update((i) => (i?.sitrep ? { ...i, sitrep: { ...i.sitrep, count: Math.max(i.sitrep.count, s.number) } } : i));
      void this.readAgain();
    } catch (e) {
      if (this.id() !== id) return;
      if (noAnswer(e)) {
        this.sitrepUnsure.set(true);
        this.sitrepError.set(
          'No clear answer came back, so this SitRep may already be made. Press Check and generate when the signal is back: it opens that SitRep if it was made, and never makes a second one.',
        );
        return;
      }
      this.sitrepTry = null;
      this.sitrepUnsure.set(false);
      if (e instanceof ApiError && e.code === 'SITREP_ALREADY_MADE') await this.showOtherSitrep(id, e.details);
      else this.sitrepError.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  /** Sends the request; null when another SitRep was filed since the page was read (then it is shown instead). */
  private async sendSitrep(req: SitrepTry) {
    try {
      return await this.api.createSitrep(req.disaster, req.body);
    } catch (e) {
      const seen = req.body.last_number;
      if (seen === undefined || !(e instanceof ApiError && e.status === 400 && e.code === 'VALIDATION_FAILED')) throw e;
      // An older server doesn't know the number, so the page looks for a newer SitRep itself, then sends without it.
      const now = await this.api.get(req.disaster),
        count = now.sitrep?.count ?? 0;
      if (count > seen) {
        const last = now.sitrep?.reports.find((r) => r.kind === 'sitrep' && r.number > seen);
        this.sitrepTry = null;
        this.sitrepUnsure.set(false);
        await this.showOtherSitrep(req.disaster, { count, latest: last ? { ...last, cutoff_at: last.created_at } : null }, now);
        return null;
      }
      req.body = { client_uuid: req.body.client_uuid };
      return await this.api.createSitrep(req.disaster, req.body);
    }
  }
  private async showOtherSitrep(id: string, details: unknown, read?: DisasterItem) {
    const d = (details ?? {}) as {
        count?: number;
        latest?: { id: string; number: number; by_name?: string; cutoff_at?: string } | null;
      },
      last = d.latest;
    const now = read ?? (await this.api.get(id).catch(() => null));
    if (this.id() !== id) return;
    // The list and the count follow, so one more press makes the next one on purpose.
    if (now) this.showRead(now);
    else
      this.item.update((i) =>
        i?.sitrep && typeof d.count === 'number' ? { ...i, sitrep: { ...i.sitrep, count: Math.max(i.sitrep.count, d.count) } } : i,
      );
    this.sitrepOther.set({
      id: last?.id ?? null,
      number: last?.number ?? null,
      text: last
        ? 'SitRep ' +
          last.number +
          ' was made' +
          (last.by_name ? ' by ' + last.by_name : '') +
          (last.cutoff_at ? ' on ' + this.short(last.cutoff_at) : '') +
          ', after you opened this page, so no other was made now.'
        : 'Another SitRep was filed for this disaster after you opened this page, so none was made now. It is in the list above.',
    });
  }
  /**
   * E4 (25 Dec 2026): Incidents reports made in Reports take SitRep numbers too, and the server leaves out the ones this
   * person can't open, so the list could go from SitRep 3 to 5 without a word. It sends the latest 12. After another
   * SitRep was found and the page could not be read again, the newest number is not in the list for that reason only.
   */
  protected notListed(sr: DisasterSitrep): string {
    const shown = sr.reports.map((r) => r.number),
      last = this.sitrepOther() ? Math.max(0, ...shown) : sr.count,
      gone: string[] = [];
    for (let n = shown.length < 12 ? 1 : Math.min(...shown); n <= last; n++) if (!shown.includes(n)) gone.push(String(n));
    if (!gone.length) return '';
    return gone.length === 1
      ? `SitRep ${gone[0]} isn’t listed here: it is an Incidents report you can’t open with your access.`
      : `SitReps ${listed(gone)} aren’t listed here: they are Incidents reports you can’t open with your access.`;
  }
  protected readonly tiers = ['highest', 'middle', 'monitoring'] as const;
  protected readonly tierLabel = TIER_LABEL;
  /** About now by the server's clock, for "due in 3 h" and "overdue"; it moves on with the page's clock. */
  private readonly rightNow = () => this.serverClock.near(this.clock.now());
  protected readonly until = (iso: string) => untilText(iso, this.rightNow());
  /** R2: overdue from the due time, so a page left on a wall screen says it without a reload. */
  protected late(s: DisasterSitrep | null) {
    return !!s && sitrepOverdue(s, this.rightNow());
  }
  /** UI review FE-07: "overdue, due 5 h ago" up to 48 hours, then "overdue by 9 days". */
  protected lateLine(iso: string) {
    const t = lateText(iso, this.rightNow());
    return t.startsWith('due') ? 'overdue, ' + t : t;
  }
  /** "was due 5 h ago, at 1 Dec, 5:00 PM", then "is overdue by 9 days (due 24 Nov, 5:00 PM)". */
  protected lateSentence(iso: string) {
    const t = lateText(iso, this.rightNow());
    return t.startsWith('due') ? 'was ' + t + ', at ' + this.short(iso) : 'is ' + t + ' (due ' + this.short(iso) + ')';
  }
  protected readonly short = dayTime;
  protected hours(h: number | null) {
    return h === 1 ? '1 hour' : `${h} hours`;
  }
  protected readonly schedule = signal<SitrepSchedule | null>(null);
  /** The hours could not be read: said in their place (30 Dec 2026: the whole card was gone without a word). */
  protected readonly scheduleUnread = signal(false);
  protected readonly scheduleReading = signal(false);
  private async readSchedule(): Promise<SitrepSchedule | null> {
    const me = this.access.current();
    if (!opensReports(me) && !canSetSitrepSchedule(me)) return null;
    try {
      const s = await this.api.schedule();
      this.scheduleUnread.set(false);
      return s;
    } catch (e) {
      // Not theirs to see, or a server without it: no card, as before.
      this.scheduleUnread.set(!(e instanceof ApiError && (e.status === 403 || e.status === 404)));
      return null;
    }
  }
  protected async scheduleAgain() {
    this.scheduleReading.set(true);
    const s = await this.readSchedule();
    this.scheduleReading.set(false);
    if (s && !this.scheduleChanged()) this.showSchedule(s);
  }
  protected readonly hoursDraft = signal<Record<'highest' | 'middle' | 'monitoring', number>>({ highest: 1, middle: 6, monitoring: 12 });
  protected readonly scheduleError = signal('');
  protected readonly scheduleChanged = computed(() => {
    const s = this.schedule(),
      d = this.hoursDraft();
    return !!s && (s.highest_hours !== d.highest || s.middle_hours !== d.middle || s.monitoring_hours !== d.monitoring);
  });
  protected okHours(h: number) {
    return Number.isInteger(h) && h >= 1 && h <= 48;
  }
  protected readonly scheduleValid = computed(() => Object.values(this.hoursDraft()).every((h) => this.okHours(h)));
  protected setHours(t: 'highest' | 'middle' | 'monitoring', v: string) {
    this.hoursDraft.update((d) => ({ ...d, [t]: v.trim() === '' ? NaN : Number(v) }));
  }
  private showSchedule(s: SitrepSchedule) {
    // What was typed for a new disaster above it stays unsaved work.
    const start = this.typed.carry(['start', 'ended']);
    this.schedule.set(s);
    this.hoursDraft.set({ highest: s.highest_hours, middle: s.middle_hours, monitoring: s.monitoring_hours });
    this.typed.settled();
    start();
  }
  /** A colleague saved other hours first: theirs are said, the typed ones stay, and Save schedule goes over their version. */
  private async otherSchedule(e: unknown) {
    const now = await this.api.schedule().catch(() => null);
    if (!now) return this.scheduleError.set(describeError(e));
    this.schedule.set(now);
    if (!this.scheduleChanged()) {
      this.showSchedule(now);
      this.toasts.success('A colleague already saved these hours.');
      return;
    }
    const theirs = { highest: now.highest_hours, middle: now.middle_hours, monitoring: now.monitoring_hours };
    this.scheduleError.set(
      'Not saved: a colleague changed the schedule first. It is now ' +
        this.tiers.map((t) => this.tierLabel[t] + ': ' + this.hours(theirs[t])).join('; ') +
        '. To use your hours instead, press Save schedule again.',
    );
  }
  protected async saveSchedule() {
    const s = this.schedule();
    if (!s || !this.scheduleValid() || this.saving()) return;
    this.saving.set(true);
    this.scheduleError.set('');
    const d = this.hoursDraft();
    try {
      this.showSchedule(
        await this.api.setSchedule({
          expected_version: s.version,
          highest_hours: d.highest,
          middle_hours: d.middle,
          monitoring_hours: d.monitoring,
        }),
      );
      this.toasts.success('SitRep schedule saved.');
      void this.load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') await this.otherSchedule(e);
      else this.scheduleError.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  protected readonly ready = computed(() => disasterStartReady(this.errorsOf()));
  /** Start pressed with something missing: each field says what to fix (red box and a line under it). */
  protected readonly tried = signal(false);
  /** "Mark as completed" asks once before it ends the disaster. */
  protected readonly askDone = signal(false);
  /** L3 (25 Dec 2026): opening a completed disaster again asks first, as its end date is taken off. */
  protected readonly askBack = signal<'active' | 'monitoring' | null>(null);
  /** The day it ended, asked when it is completed: today, or the end date it had before it was opened again. */
  protected readonly endDraft = signal('');
  protected readonly endError = signal('');
  protected readonly ends = inject(DisasterEnds);
  /**
   * Leaving asks first when the disaster being started, the day it ended or the hours of the SitRep schedule were filled in
   * and not saved. Opening or closing a form is where its next change starts, so what the page fills in itself never asks.
   */
  readonly typed = typedWork({
    read: () => {
      const { name, hazard, level, started_on, state } = this.draft();
      return { start: { name, hazard, level, started_on, state }, ended: this.endDraft(), hours: this.hoursDraft() };
    },
    ask: () => {
      const hours = this.scheduleChanged(),
        start = this.formOpen() && (!hours || !!this.draft().name.trim() || !!this.draft().hazard);
      if (hours)
        return start
          ? 'This disaster isn’t started yet, and the SitRep schedule isn’t saved. Leave this page and discard both?'
          : 'The SitRep schedule isn’t saved yet. Leave this page and discard the hours you typed?';
      return start
        ? 'This disaster isn’t started yet. Leave this page and discard what you entered?'
        : 'This disaster isn’t marked as completed yet. Leave this page and discard the end date you chose?';
    },
  });
  /** The start form opened, closed or was saved. Hours typed in the SitRep schedule under it are still not saved. */
  private startSettled() {
    const hours = this.typed.carry(['hours']);
    this.typed.settled();
    hours();
  }
  protected setEnd(v: string) {
    this.endDraft.set(v);
    this.endError.set('');
  }
  protected mark(state: 'active' | 'monitoring') {
    this.formError.set('');
    if (this.item()?.disaster.state === 'completed') {
      this.askBack.set(state);
      this.focusOn('dz-back-q');
    } else void this.change({ state });
  }
  /** Keep it completed, or Escape: the question goes and the focus is back on the button that asked it. */
  protected keepCompleted() {
    const state = this.askBack();
    if (!state || this.saving()) return;
    this.askBack.set(null);
    this.focusOn('dz-to-' + state);
  }
  protected async complete() {
    const it = this.item(),
      on = this.endDraft(),
      today = this.todayNow();
    if (!it || this.saving()) return;
    this.endError.set(
      !on
        ? 'Give the day it ended.'
        : on > today
          ? 'The end date can’t be later than today.'
          : on < it.disaster.started_on
            ? 'It started on ' + day(it.disaster.started_on) + ', so it can’t have ended before that.'
            : '',
    );
    // Today is left to the server, which uses the day it is saved.
    if (!this.endError()) await this.change({ state: 'completed', ...(on === today ? {} : { ended_on: on }) });
    if (this.endError()) afterNextRender(() => document.getElementById('dz-ended')?.focus(), { injector: this.injector });
  }
  private readonly errorsOf = computed(() => disasterStartErrors(this.draft(), this.today()));
  protected readonly current = computed(() => this.items().filter((i) => i.disaster.state !== 'completed'));
  protected readonly activeCount = computed(() => this.current().filter((i) => i.disaster.state === 'active').length);
  protected readonly done = computed(() =>
    this.items()
      .filter((i) => i.disaster.state === 'completed')
      .sort((a, b) => (b.disaster.ended_on ?? b.disaster.started_on).localeCompare(a.disaster.ended_on ?? a.disaster.started_on)),
  );
  /** Designer (9 Dec 2026): find a disaster by name, and show one state at a time (All, Active, Monitoring, Completed). */
  protected readonly q = signal('');
  protected readonly show = signal<'all' | DisasterState>('all');
  protected readonly openPage = signal(0);
  protected readonly donePage = signal(0);
  protected find(v: string) {
    this.q.set(v);
    this.openPage.set(0);
    this.donePage.set(0);
  }
  protected pick(k: 'all' | DisasterState) {
    this.show.set(k);
    this.openPage.set(0);
    this.donePage.set(0);
  }
  /** Edge matrix O1 (25 Dec 2026): the list's search and state chip, from its address (`?q=`, `?state=`). */
  private readList(p: ParamMap) {
    this.find(p.get('q') ?? '');
    this.pick(this.showOptions().find((o) => o.key === p.get('state'))?.key ?? 'all');
  }
  private matches(i: DisasterItem) {
    return textHas(i.disaster.name, this.q());
  }
  protected readonly showOptions = computed(() => {
    const n = (st: DisasterState) => this.items().filter((i) => i.disaster.state === st).length;
    return [
      { key: 'all' as const, label: 'All', n: this.items().length },
      { key: 'active' as const, label: 'Active', n: n('active') },
      { key: 'monitoring' as const, label: 'Monitoring', n: n('monitoring') },
      { key: 'completed' as const, label: 'Completed', n: n('completed') },
    ];
  });
  /** Open disasters shown: active first, then monitoring, newest start first in each. */
  protected readonly openShown = computed(() =>
    this.show() === 'completed'
      ? []
      : this.current()
          .filter((i) => (this.show() === 'all' || i.disaster.state === this.show()) && this.matches(i))
          .sort((a, b) =>
            a.disaster.state === b.disaster.state
              ? b.disaster.started_on.localeCompare(a.disaster.started_on)
              : a.disaster.state === 'active'
                ? -1
                : 1,
          ),
  );
  protected readonly openPaged = computed(() => pageOf(this.openShown(), this.openPage(), 10));
  protected readonly doneShown = computed(() =>
    this.show() === 'all' || this.show() === 'completed' ? this.done().filter((i) => this.matches(i)) : [],
  );
  protected readonly donePaged = computed(() => pageOf(this.doneShown(), this.donePage(), 10));
  /** What the empty list means, naming the search and the state chip that are on. */
  protected readonly noneLine = computed(() => {
    const q = this.q().trim(),
      st = this.show();
    if (q)
      return st === 'all' ? `No disaster’s name has “${q}”.` : `No ${DISASTER_STATE_LABEL[st].toLowerCase()} disaster’s name has “${q}”.`;
    return st === 'active'
      ? 'No disaster is active now.'
      : st === 'monitoring'
        ? 'No disaster is being monitored now.'
        : st === 'completed'
          ? 'No disaster has been completed yet.'
          : '';
  });
  /** DR-74: the reports a completed disaster still needs, with their due dates. */
  protected readonly finals = computed(() => {
    const it = this.item(),
      d = it?.disaster;
    return d?.ended_on ? finalReports(d.ended_on, it?.sitrep?.reports, d.updated_at, d.completed_at, this.saved()?.reports) : [];
  });
  protected readonly addedAfterDue = addedAfterDue;
  protected readonly seesReports = computed(() => opensReports(this.access.current()));
  private readonly reportsApi = inject(ExecutiveApi);
  /** E6 (25 Dec 2026): the DSWD and OCD reports already made in Reports; the page kept asking for them. Null while read. */
  protected readonly saved = signal<SavedReports | null>(null);
  private savedEpoch = 0;
  protected async loadSaved() {
    const epoch = ++this.savedEpoch,
      id = this.item()?.disaster.id,
      me = this.access.current();
    this.saved.set(null);
    if (!id) return;
    // One barangay's own report is not the town's, so it is never called made.
    const got: SavedReports =
      opensReports(me) && wholeMunicipality(me) ? await savedReports(this.reportsApi, id) : { state: 'none', reports: [] };
    if (epoch === this.savedEpoch) this.saved.set(got);
  }
  /** What the list can't know about the DSWD and OCD reports it still asks for; '' once both are made. */
  protected readonly savedSay = computed(() => {
    const state = this.saved()?.state;
    if (this.finals().every((f) => f.made || !f.due)) return '';
    if (!state) return 'Checking which ones are made already…';
    if (state === 'read') return 'A report made for other offices or barangays doesn’t show as made here.';
    return state === 'none'
      ? 'With your access this page can’t tell whether the DSWD and OCD reports are made already.'
      : 'Not every saved report could be checked, so one listed as due may be made already. ';
  });
  /** Matrix S S2.82: what completing it today starts, said in the question. */
  protected finalsAhead() {
    const today = this.today(),
      on = this.endDraft() || today,
      [, dromic, ocd] = finalReports(on),
      by = (d: string) => this.day(d) + (d < today ? ' (already past)' : '');
    if (addedAfterDue(on, this.item()?.disaster.created_at ?? ''))
      return 'With an end date of ' + this.day(on) + ', its final reports were due before it was added here, so none is asked for.';
    return (
      (on === today ? 'Completing it today' : 'An end date of ' + this.day(on)) +
      ' starts the final reports: the final SitRep now, the DROMIC terminal report by ' +
      by(dromic.due!) +
      ' and the lessons-learned report by ' +
      by(ocd.due!) +
      '.'
    );
  }
  private readonly injector = inject(Injector);
  /**
   * DR-74: where each final report is made, only for someone who can make it there. One already made is opened; when it may
   * not be the final one ("If not, make a new one"), it can be made here too.
   */
  protected finalLinks(f: FinalReport, it: DisasterItem): FinalLink[] {
    const open: FinalLink | null = f.id
        ? {
            link: '/sakuna/reports-and-executive/library',
            query: { snapshot: f.id },
            label: f.key === 'dromic' ? 'Open the evacuation & relief report' : 'Open the after-action report',
          }
        : null,
      make = open && f.made ? null : this.makeLink(f.key, it);
    return [open, make].filter((l): l is FinalLink => !!l);
  }
  private makeLink(key: FinalReport['key'], it: DisasterItem): FinalLink | null {
    if (key === 'sitrep') return it.sitrep ? { link: [BASE, it.disaster.id], query: { tab: 'sitreps' }, label: 'Open SitReps' } : null;
    if (!this.canGenerate()) return null;
    return key === 'dromic'
      ? {
          link: '/sakuna/reports-and-executive/library',
          query: { make: 'evacuation', event: it.disaster.id },
          label: 'Make the evacuation & relief report',
        }
      : {
          link: '/sakuna/reports-and-executive/library',
          query: { make: 'afteraction', event: it.disaster.id },
          label: 'Make the after-action report',
        };
  }
  protected opens(slug: string) {
    return canOpenSub(this.access.current(), 'sakuna', slug);
  }

  protected readonly dashDesc = 'Active and monitored disasters.';
  private total(pick: (i: DisasterItem) => number | null | undefined) {
    const v = this.current()
      .map(pick)
      .filter((x): x is number => typeof x === 'number');
    return v.length ? num(v.reduce((a, b) => a + b, 0)) : null;
  }
  /**
   * A banner figure, or in small muted words "Not counted yet" (UI review FE-07). Live run H2.ADM.3 (25 Dec 2026): the
   * server leaves a block out for someone without access to it, so those figures read "Not in your access" instead.
   */
  private fig(value: string | null, label: string, mine: boolean): BannerFigure {
    return value === null ? { value: this.counted(null, mine), label, missing: true } : { value, label };
  }
  protected readonly notInAccess = NOT_IN_ACCESS;
  /** Whether the open disasters' figures of one kind came with the list; with no open disaster there is none to see. */
  private seen(block: 'incidents' | 'damage') {
    return !this.current().length || this.current().some((i) => !!i.figures[block]);
  }
  protected readonly dashFigures = computed<BannerFigure[]>(() => [
    this.listRead()
      ? { value: String(this.activeCount()), label: this.activeCount() === 1 ? 'active disaster' : 'active disasters', tone: 'danger' }
      : this.fig(null, 'active disasters', true),
    this.fig(
      this.total((i) => i.figures.damage?.families),
      'families affected',
      this.seen('damage'),
    ),
    this.fig(
      this.total((i) => i.figures.incidents?.open),
      'open incidents',
      this.seen('incidents'),
    ),
  ]);
  protected readonly desc = computed(() => {
    const d = this.item()?.disaster;
    if (!d) return '';
    return `${HAZARD_LABEL[d.hazard]} · ${showsLevel(d) ? LEVEL_LABEL[d.level] + ' · ' : ''}${DISASTER_STATE_LABEL[d.state]} · started ${day(d.started_on)}${d.ended_on ? ', ended ' + day(d.ended_on) : ''}`;
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    const f = this.item()?.figures,
      id = this.id() ?? '';
    if (!f) return [];
    // FI-19 (24 Dec 2026): each figure opens the list it counts, with the filter that made it, for those who can open it.
    const go = (b: BannerFigure, link: string | string[] | null, query: Record<string, string> | null = null): BannerFigure =>
      link && !b.missing ? { ...b, link, query } : b;
    const damage = this.opens('damage-and-needs'),
      seen = !!f.damage;
    const lists = wholeMunicipality(this.access.current()) && EVACUEE_LIST_SUBS.some((x) => this.opens(x));
    return [
      go(
        this.fig(f.damage?.families == null ? null : shown(f.damage.families), 'families affected', seen),
        damage ? [BASE, id, 'affected'] : null,
      ),
      go(
        this.fig(f.damage?.people == null ? null : shown(f.damage.people), 'people affected', seen),
        damage ? [BASE, id, 'affected'] : null,
      ),
      go(
        this.fig(f.incidents ? `${f.incidents.open}` : null, 'open incidents', !!f.incidents),
        this.canIncidents() ? '/sakuna/incident-reports' : null,
        {
          event: id,
          status: 'open',
        },
      ),
      go(
        this.fig(f.damage ? `${f.damage.validated} of ${f.damage.assessments}` : null, 'damage reports validated', seen),
        damage ? '/sakuna/damage-and-needs' : null,
        { event: id, status: 'validated' },
      ),
      ...(f.evacuees_recorded && f.evacuees_recorded.families > 0
        ? [
            go(
              { value: shown(f.evacuees_recorded.families), label: 'families on imported evacuee lists' },
              lists ? [BASE, id, 'evacuee-lists'] : null,
            ),
          ]
        : []),
    ];
  });
  /** Families and people on the evacuee lists imported for a disaster, when there are any (never live centre counts). */
  protected onLists(i: DisasterItem) {
    const ev = i.figures.evacuees_recorded;
    return ev && (ev.families > 0 || ev.people > 0) ? ev : null;
  }
  /** The completed table shows the imported-list column when the person may see those lists. */
  protected readonly listsShown = computed(() => this.done().some((i) => !!i.figures.evacuees_recorded));
  protected familiesText(n: number) {
    return shown(n) + (n === 1 ? ' family' : ' families');
  }
  /** UI review FE-07: a figure, or "Not counted yet" when nobody has reported it; "Not in your access" when it isn't the person's to see. */
  protected counted(v: number | null | undefined, mine: boolean) {
    return v === null || v === undefined ? (mine ? 'Not counted yet' : NOT_IN_ACCESS) : shown(v);
  }
  protected peopleText(n: number) {
    return shown(n) + (n === 1 ? ' person' : ' people');
  }
  /** Families and people affected on one line, or '' when neither is counted yet (designer, 9 Dec 2026). */
  protected affected(i: DisasterItem) {
    const d = i.figures.damage,
      parts: string[] = [];
    if (d?.families !== null && d?.families !== undefined) parts.push(this.familiesText(d.families));
    if (d?.people !== null && d?.people !== undefined) parts.push(this.peopleText(d.people));
    return parts.join(' · ');
  }
  protected cap(t: string) {
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  private readonly casualtyList = inject(CasualtyListKept);
  protected readonly views = computed<BoardTab[]>(() =>
    disasterViews(
      this.id() ?? '',
      (slug) => this.opens(slug),
      this.item()?.figures.incidents?.total ?? null,
      !!this.item()?.sitrep,
      wholeMunicipality(this.access.current()),
      this.casualtyList.here(),
    ),
  );

  // ------------------------------------------------------------ board 6 (owner, 30 Nov 2026): the Overview in tabs
  private readonly tabParam = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('tab'))), { initialValue: null });
  /** This page's tab: SitReps only for those who see them (the server sends a disaster's SitReps only to them). */
  protected readonly part = computed<Part>(() => {
    const t = this.tabParam();
    return (t === 'evacuation' && EVACUATION_SUBS.some((x) => this.opens(x))) || (t === 'sitreps' && !!this.item()?.sitrep)
      ? t
      : 'response';
  });
  protected readonly byBarangay = signal(false);
  private readonly registerApi = inject(IncidentRegisterApi);
  private readonly analyticsApi = inject(SakunaAnalyticsApi);
  protected readonly canIncidents = computed(() => this.opens('incident-reports') || this.opens('command-and-response'));
  protected readonly canAdvisories = computed(() => this.opens('advisories-and-alerts'));
  /** Edge matrix M5 and M8 (25 Dec 2026): the barangays a limited person sees, in words; '' for whole-town staff. */
  protected readonly ownArea = computed(() => limitedArea(this.access.current()));
  protected readonly leftOut = advisoriesLeftOut;
  protected noAdvisory() {
    return noAdvisoryLine(
      this.ownArea(),
      this.advLinked() ? 'No advisory linked to this disaster is in effect.' : 'No advisories are in effect now.',
    );
  }
  /** Linking happens on the case itself (Command & response, Edit): the list opens on the reports not linked yet. */
  protected readonly canLink = computed(
    () => this.opens('command-and-response') && can(this.access.current(), 'sakuna', 'Command & response', 'Edit'),
  );
  protected readonly canPublish = computed(
    () => this.canAdvisories() && can(this.access.current(), 'sakuna', 'Advisories & alerts', 'Edit advisory'),
  );
  /** The newest linked reports (null until read), from the register filtered by this disaster (`event_id`). */
  protected readonly incRows = signal<RegisterItem[] | null>(null);
  protected readonly incMore = signal(false);
  protected readonly incError = signal('');
  /** The server refused the linked reports: said as access, with no "Try again" (live run H2.TGT.2, 25 Dec 2026). */
  protected readonly incRefused = signal(false);
  protected readonly showClosed = signal(false);
  private readonly advReply = signal<object | null>(null);
  protected readonly advError = signal('');
  /** The advisories could not be read; a refusal is about the person's access, not a failure. */
  private readonly advFailed = signal(false);
  private incEpoch = 0;
  private advEpoch = 0;
  protected readonly route = recordRoute;
  protected readonly ago = (iso: string) => waited(iso, this.rightNow());
  protected typeWords(t: string) {
    return typeLabel(t);
  }
  protected phaseOf(x: RegisterItem) {
    return statusLabel(x);
  }
  protected phasePill(x: RegisterItem) {
    return 'tone-' + statusTone(x);
  }
  private phaseKey(x: RegisterItem) {
    return (x.kind === 'command' ? x.phase : x.legacy_status) ?? '';
  }
  protected readonly linked = computed(() => (this.incRows() ?? []).slice(0, 5));
  protected readonly mapPins = computed<MapPin[]>(() =>
    (this.incRows() ?? [])
      .filter((x) => this.showClosed() || !isClosed(this.phaseKey(x)))
      .map((x) => ({
        id: x.kind + x.id,
        ref: x.ref,
        type: typeLabel(x.type),
        barangay: x.barangay,
        phase: this.phaseKey(x),
        lat: x.location?.lat ?? null,
        lng: x.location?.lng ?? null,
        updated_at: x.updated_at,
        sos: x.type === 'sos',
        link: recordRoute(x),
      })),
  );
  /** Whether this person may read the reports: the access says so, and the server did not refuse. */
  protected readonly seesIncidents = computed(() => this.canIncidents() && !this.incRefused());
  protected readonly needsReports = 'Incident figures need Incident reports access. Ask the Super Admin for it.';
  /** Read, and not one of them has a place: a closed one counts too, "Show closed" shows it. */
  protected readonly noPlaces = computed(() => {
    const rows = this.incRows();
    if (!rows || this.incError() || this.incRefused()) return false;
    return !rows.some((x) => mapPoint(x.location?.lat ?? null, x.location?.lng ?? null));
  });
  protected readonly mapLine = computed(() => {
    const rows = this.incRows();
    if (!rows) return '';
    const total = this.item()?.figures.incidents?.total ?? rows.length,
      placed = rows.filter((x) => x.location?.lat !== null && x.location?.lat !== undefined && x.location?.lng !== null).length;
    return (
      total +
      (total === 1 ? ' incident linked to this disaster · ' : ' incidents linked to this disaster · ') +
      placed +
      (placed === 1 ? ' has a location' : ' have a location') +
      (this.incMore() ? ' among the newest ' + rows.length : '')
    );
  });
  protected readonly sosCount = computed(
    () => (this.incRows() ?? []).filter((x) => x.type === 'sos' && !isClosed(this.phaseKey(x))).length,
  );
  protected readonly pipeline = computed(() => {
    const rows = this.incRows() ?? [];
    const n = (k: string) => rows.filter((x) => (k === 'closed' ? isClosed(this.phaseKey(x)) : this.phaseKey(x) === k)).length;
    const counts = PIPE.map(([key, label, tone]) => ({ key, label, tone, value: n(key) }));
    const max = Math.max(1, ...counts.map((c) => c.value));
    return counts.map((c) => ({ ...c, pct: c.value ? Math.max(3, Math.round((c.value / max) * 100)) : 0 }));
  });
  /** Advisories in effect linked to this disaster, from the advisories in effect now (each carries its disaster). */
  private readonly advSrc = computed(() => newField<AdvisoryInEffect[]>(this.advReply(), 'in_effect_items', ['managed']));
  protected readonly advState = computed<'loading' | 'ok' | 'latest' | 'error'>(() =>
    this.advError() ? 'error' : !this.advReply() ? 'loading' : needsLatest(this.advSrc()) ? 'latest' : this.advSrc()?.data ? 'ok' : 'error',
  );
  /**
   * Advisories carry no disaster link yet (the server accepts event_id but does not apply it, and every event_id is null):
   * until one does, the block lists every advisory in effect now and says so; once they are linked, only this disaster's.
   */
  protected readonly advLinked = computed(() => (this.advSrc()?.data ?? []).some((a) => !!a.event_id));
  protected readonly advList = computed(() => {
    const d = this.item()?.disaster,
      linked = this.advLinked();
    return (this.advSrc()?.data ?? [])
      .filter((a) => !linked || a.event_id === this.id())
      .map((a) => ({
        ...a,
        level: LEVEL_WORD[a.level] ?? a.level,
        tone: LEVEL_TAG[a.level] ?? 'tone-slate',
        // Matrix S S2.69: one naming another signal than the disaster is at now is pointed out to replace.
        outdated: d ? outdatedSignal(a, d, linked) : '',
      }));
  });
  /** The four cards for this disaster: open incidents (its own figure), then what waits and what a team is on, and its advisories. */
  protected readonly respCards = computed<
    {
      label: string;
      icon: string;
      tone: string;
      value: string;
      say: string;
      note: string;
      side: { name: string; n: number }[];
      link: string | null;
      query: Record<string, string> | null;
    }[]
  >(() => {
    const it = this.item(),
      id = this.id() ?? '',
      rows = this.incRows(),
      inc = it?.figures.incidents;
    const list = this.canIncidents() ? '/sakuna/incident-reports' : null;
    // Edge cases (25 Dec 2026): a report already found a duplicate or not actionable waits for closing, not for validation.
    const reviewed = (rows ?? []).filter(reviewedNoTeam).length;
    const at = (k: string) => (rows ?? []).filter((x) => this.phaseKey(x) === k && !reviewedNoTeam(x));
    const count = (k: string) => (rows ? String(at(k).length) + (this.incMore() ? '+' : '') : '');
    // Only while every linked report was read: names that don't add up to the figure say nothing.
    const places = (list: { barangay: string }[]) => (this.incMore() ? [] : where(list.map((x) => x.barangay)));
    const wait = !this.canIncidents() || this.incRefused() ? NOT_IN_ACCESS : this.incError() ? 'Could not load' : rows ? '' : 'Loading…';
    const adv = this.advState();
    const q = (extra: Record<string, string> = {}): Record<string, string> => ({ event: id, ...extra });
    const cards = [
      {
        label: 'Active incidents',
        icon: 'alert',
        tone: 'tone-rose',
        value: inc ? String(inc.open) : '',
        say: inc ? '' : NOT_IN_ACCESS,
        note: 'Linked here, not yet closed',
        side: mostFirst((inc?.by_barangay ?? []).map((b) => ({ name: b.barangay || 'Not recorded', n: b.open }))),
        link: list,
        query: q({ status: 'open' }),
      },
      {
        label: 'Awaiting validation',
        icon: 'clock',
        tone: 'tone-gold',
        value: count('received'),
        say: wait,
        note: 'Received, not yet validated' + (reviewed ? ' · ' + reviewed + ' reviewed, to be closed' : ''),
        side: places(at('received')),
        link: list,
        query: q({ phase: 'received' }),
      },
      {
        label: 'Responding',
        icon: 'send',
        tone: 'tone-blue',
        value: count('responding'),
        say: wait,
        note: 'A team is on the way or on site',
        side: places(at('responding')),
        link: list,
        query: q({ phase: 'responding' }),
      },
      {
        label: 'Advisories in effect',
        icon: 'megaphone',
        tone: 'tone-brand-soft',
        value: adv === 'ok' ? String(this.advList().length) : '',
        say: !this.canAdvisories()
          ? NOT_IN_ACCESS
          : adv === 'latest'
            ? 'Not available'
            : adv === 'error'
              ? 'Could not load'
              : adv === 'loading'
                ? 'Loading…'
                : '',
        note:
          adv === 'latest'
            ? 'This needs the latest server'
            : this.advLinked()
              ? 'Linked to this disaster' + (this.ownArea() ? '; town-wide ones not counted' : '')
              : this.ownArea()
                ? 'Only to ' + this.ownArea() + '; town-wide ones not counted'
                : 'All in effect now, not by disaster',
        side: adv === 'ok' ? where(this.advList().map((a) => a.area_label)) : [],
        link: this.canAdvisories() ? '/sakuna/advisories-and-alerts' : null,
        query: null,
      },
    ].filter((c) => c.say !== NOT_IN_ACCESS);
    // 29 Dec 2026: four cards that only said "Not in your access" told nobody anything. One card alone would repeat the advisories below.
    return cards.length > 1 ? cards : [];
  });
  async loadIncidents() {
    const it = this.item(),
      epoch = ++this.incEpoch;
    this.incError.set('');
    this.incRefused.set(false);
    if (!it || !this.canIncidents()) {
      this.incRows.set(null);
      return;
    }
    try {
      const page = await this.registerApi.list(
        { event_id: it.disaster.id, from: it.disaster.started_on, to: it.disaster.ended_on ?? this.todayNow() },
        null,
        LINKED_MAX,
      );
      if (epoch !== this.incEpoch) return;
      this.incRows.set(page.items);
      this.incMore.set(!!page.next_cursor);
    } catch (e) {
      if (epoch === this.incEpoch) {
        this.incRows.set(null);
        this.incRefused.set(isRefused(e));
        this.incError.set(readProblem(e));
      }
    }
  }
  /**
   * Edge matrix M5 (25 Dec 2026): whose centers the Evacuation tab counts. Staff limited to some barangays are given
   * their own centers only, and read Tawad's number as the town's.
   */
  protected readonly evacScope = computed(() =>
    this.ownArea()
      ? 'Only the centers in ' + this.ownArea() + ' are counted, not the whole municipality, and not per disaster.'
      : this.evac()?.complete === false
        ? 'People in centers are not counted per disaster.'
        : 'People in centers are counted for the whole municipality, not per disaster.',
  );
  /**
   * Today's center figures for the Evacuation tab, for the person's barangays (the server does not split them by disaster).
   * E1 and EC-1 (25 Dec 2026): with the people in a center whose approval ended, and what the count leaves out.
   */
  protected readonly evac = signal<CentresInside | null>(null);
  protected readonly evacSay = signal('');
  /** The counts could not be read; a refusal is about the person's access, not a failure. */
  protected readonly evacFailed = signal(false);
  protected readonly evacTop = computed(() => (this.evac()?.centres ?? []).slice(0, 5));
  protected evacFig(v: number | null) {
    return v === null ? 'Not counted' : num(v);
  }
  private evacEpoch = 0;
  async loadEvacuation() {
    const epoch = ++this.evacEpoch;
    this.evac.set(null);
    this.evacFailed.set(false);
    this.evacSay.set('Reading today’s counts…');
    try {
      const r = await this.analyticsApi.centres(last90(this.serverClock.near()));
      if (epoch !== this.evacEpoch) return;
      const c = centresInside(r, { everyOffice: this.access.current().superAdmin }),
        failed = !c && [r.managed, r.roster].some((b) => b?.status === 'unavailable');
      this.evac.set(c);
      this.evacFailed.set(failed);
      this.evacSay.set(c ? '' : failed ? 'Today’s counts could not be read.' : 'Today’s counts aren’t in your access.');
    } catch (e) {
      if (epoch !== this.evacEpoch) return;
      this.evacFailed.set(!isRefused(e));
      this.evacSay.set(isRefused(e) ? 'Today’s counts aren’t in your access.' : describeError(e));
    }
  }
  async loadAdvisories() {
    const id = this.id(),
      epoch = ++this.advEpoch;
    this.advError.set('');
    this.advFailed.set(false);
    this.advReply.set(null);
    if (!id || !this.canAdvisories()) return;
    try {
      const r = await this.analyticsApi.advisories({ ...last90(this.serverClock.near()), event_id: id });
      if (epoch === this.advEpoch) this.advReply.set(r);
    } catch (e) {
      if (epoch !== this.advEpoch) return;
      this.advFailed.set(!isRefused(e));
      this.advError.set(readProblem(e));
    }
  }

  // ------------------------------------------------- FI-21 and FI-18 (24 Dec 2026): what is still open, the Mayor's page
  private readonly reliefApi = inject(ReliefApi);
  private readonly intakeApi = inject(ReliefIntakeApi);
  private readonly listsApi = inject(ReliefListsApi);
  protected readonly canRelief = computed(() => this.opens('relief-and-logistics'));
  /** D2 (25 Dec 2026): only the Super Admin is sent every office's relief operations; anyone else reads whose these are. */
  protected readonly ownRelief = computed(() => this.canRelief() && !seesAllRelief(this.access));
  /** Today's center figures are read for those the Evacuation tab is for. */
  private readonly canCentres = computed(() => EVACUATION_SUBS.some((x) => this.opens(x)));
  /** This disaster's relief operations (null until read, or when they can't be). */
  protected readonly reliefOps = signal<ReliefCycle[] | null>(null);
  protected readonly reliefSay = signal('');
  /** They could not be read; a refusal is about the person's access, not a failure. */
  private readonly reliefFailed = signal(false);
  private reliefEpoch = 0;
  async loadRelief(): Promise<ReliefCycle[] | null> {
    const id = this.id(),
      epoch = ++this.reliefEpoch;
    this.reliefSay.set('');
    this.reliefFailed.set(false);
    if (!id || !this.canRelief()) {
      this.reliefOps.set(null);
      return null;
    }
    try {
      const out: ReliefCycle[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 4; i++) {
        const page = await this.reliefApi.cycles({ cursor, limit: 50 });
        out.push(...page.items.filter((c) => c.event_id === id));
        cursor = page.next_cursor ?? undefined;
        if (!cursor) break;
      }
      // Open operations first, then the newest.
      out.sort((a, b) => Number(reliefOpen(b)) - Number(reliefOpen(a)) || b.opens_at.localeCompare(a.opens_at));
      if (epoch === this.reliefEpoch) this.reliefOps.set(out);
      return out;
    } catch (e) {
      if (epoch === this.reliefEpoch) {
        this.reliefOps.set(null);
        this.reliefFailed.set(!isRefused(e));
        this.reliefSay.set(describeError(e));
      }
      return null;
    }
  }
  /** When this disaster was last read: its own figures (signal, incidents, damage, next SitRep) are as of then. */
  private readAt = 0;
  /** Its newest read failed, so those figures are from an earlier one. */
  private readonly oldFigures = signal(false);
  private showRead(it: DisasterItem) {
    this.readAt = Date.now();
    this.oldFigures.set(false);
    this.item.set(it);
  }
  /** Reads this disaster again: its figures may be hours old on a page left open. A read that failed keeps those at hand. */
  private async readAgain() {
    const id = this.item()?.disaster.id;
    if (!id) return;
    const fresh = await this.api.get(id).catch(() => null),
      now = this.item()?.disaster;
    if (!now || now.id !== id) return;
    this.oldFigures.set(!fresh);
    // A change saved meanwhile is newer than this answer.
    if (!fresh || fresh.disaster.version < now.version) return;
    this.ends.remember(fresh.disaster);
    this.showRead(fresh);
  }
  /** Mark as completed: asks, and reads what is still open while the question shows. */
  protected readonly checking = signal(false);
  private checkEpoch = 0;
  protected async ask() {
    const d = this.item()?.disaster;
    this.endDraft.set((d && this.ends.before(d)) ?? this.todayNow());
    this.endError.set('');
    this.askDone.set(true);
    this.typed.settled();
    // S1 (25 Dec 2026): the pressed button makes way for the question, so focus moves to the question, and back on Keep it open.
    this.focusOn('dz-done-q');
    await this.check(['own', 'centres', 'relief', 'advisories']);
  }
  /** Finding 9 (25 Dec 2026): Try again repeats only the reads that failed, so the end date typed stays. */
  protected async checkAgain() {
    this.focusOn('dz-done-q');
    await this.check(this.unchecked().map((u) => u.part));
  }
  private async check(parts: OpenPart[]) {
    const epoch = ++this.checkEpoch;
    this.checking.set(true);
    try {
      await Promise.all([
        parts.includes('own') ? this.readAgain() : null,
        parts.includes('centres') && this.canCentres() ? this.loadEvacuation() : null,
        parts.includes('relief') ? this.loadRelief() : null,
        parts.includes('advisories') ? this.loadAdvisories() : null,
      ]);
    } finally {
      // Asked again meanwhile (Keep it open, then the button once more): that check is the one to wait for.
      if (epoch === this.checkEpoch) this.checking.set(false);
    }
  }
  protected keepOpen() {
    if (this.saving()) return;
    this.askDone.set(false);
    this.typed.settled();
    this.focusOn('dz-done-btn');
  }
  private focusOn(id: string) {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }
  /**
   * FI-21: damage reports not validated, open incidents, people in centers, open relief operations and advisories in
   * effect, each with its list.
   */
  protected readonly stillOpen = computed(() => {
    const it = this.item();
    if (!it) return [];
    const id = it.disaster.id,
      out: { key: string; text: string; link: string | string[] | null; query: Record<string, string> | null }[] = [];
    // DMG-1 and O4 (25 Dec 2026): a draft, sent or returned damage report never reaches the final SitRep, and a newer
    // server takes no more changes to it once the disaster is completed.
    const dmg = it.figures.damage,
      waiting = dmg ? dmg.assessments - dmg.validated : 0;
    if (dmg && waiting > 0)
      out.push({
        key: 'damage',
        text:
          (dmg.assessments === 1 ? '1 damage report' : num(waiting) + ' of ' + num(dmg.assessments) + ' damage reports') +
          (waiting === 1 ? ' isn’t validated yet, so its' : ' aren’t validated yet, so their') +
          ' families won’t be in the final SitRep',
        link: this.opens('damage-and-needs') ? '/sakuna/damage-and-needs' : null,
        query: { event: id },
      });
    const inc = it.figures.incidents?.open ?? 0;
    if (inc)
      out.push({
        key: 'incidents',
        text: inc === 1 ? '1 incident report linked to it is still open' : num(inc) + ' incident reports linked to it are still open',
        link: this.canIncidents() ? '/sakuna/incident-reports' : null,
        query: { event: id, status: 'open' },
      });
    const ev = this.evac(),
      people = ev?.people ?? 0,
      unknown = ev?.uncounted ?? [];
    if (people)
      out.push({
        key: 'centres',
        text:
          (ev?.floor ? 'At least ' : '') +
          num(people) +
          (people === 1 ? ' person is' : ' people are') +
          ' still in evacuation centers (' +
          (this.ownArea() ? 'only the centers in ' + this.ownArea() + ', and ' : ev?.complete ? 'all centers, ' : '') +
          'not only for this disaster)',
        link: this.opens('centre-profiles') ? '/sakuna/evacuation-centres' : null,
        query: { status: 'in-use' },
      });
    // EC-1 (25 Dec 2026): a center nobody could count is not an empty one.
    if (unknown.length)
      out.push({
        key: 'uncounted',
        text:
          (unknown.length === 1
            ? 'The people in ' + unknown[0] + ' could not be counted'
            : 'The people in ' + num(unknown.length) + ' centers could not be counted: ' + listed(unknown)) +
          '. Check that no one is inside.',
        link: this.opens('centre-profiles') ? '/sakuna/evacuation-centres' : null,
        query: null,
      });
    // Matrix S S2.82 (25 Dec 2026): one open operation or one advisory is named and opens itself, not its list.
    const openOps = (this.reliefOps() ?? []).filter(reliefOpen),
      ops = openOps.length;
    if (ops === 1)
      out.push({
        key: 'relief',
        text: openOps[0].name + ', its relief operation, is still open',
        link: this.canRelief() ? ['/sakuna/relief-and-logistics/operations', openOps[0].id] : null,
        query: null,
      });
    else if (ops)
      out.push({
        key: 'relief',
        text: ops + ' relief operations for it are still open',
        link: this.canRelief() ? '/sakuna/relief-and-logistics/operations' : null,
        query: { event: id },
      });
    const advs = this.advState() === 'ok' ? this.advList() : [],
      adv = advs.length,
      all = this.advLinked()
        ? ''
        : this.ownArea()
          ? ' (not only for this disaster; ones for the whole municipality aren’t listed)'
          : ' (all advisories, not only for this disaster)';
    if (adv === 1)
      out.push({
        key: 'advisories',
        text: '“' + advs[0].title + '” is still in effect' + all,
        link: this.canAdvisories() ? ['/sakuna/advisories-and-alerts/review', advs[0].id] : null,
        query: null,
      });
    else if (adv)
      out.push({
        key: 'advisories',
        text: adv + ' advisories are still in effect' + all,
        link: this.canAdvisories() ? '/sakuna/advisories-and-alerts' : null,
        query: null,
      });
    return out;
  });
  /** What to do about the list: damage reports come before completing, everything else can still be closed after it. */
  protected readonly openHow = computed(() => {
    const keys = this.stillOpen().map((o) => o.key),
      damage = keys.includes('damage'),
      others = keys.some((k) => k !== 'damage' && k !== 'uncounted');
    return [
      damage ? 'Have the damage reports sent and validated first; the final SitRep counts only validated ones.' : '',
      others ? (damage ? 'The others stay' : 'They stay') + ' open after the disaster is completed: close them on their own pages.' : '',
    ].filter(Boolean);
  });
  /**
   * Finding 9 (25 Dec 2026): what could not be read, so a failed read never passes as "Nothing you can see is still open".
   * A refused one isn't here: it is outside the person's access, and the question speaks of what they can see.
   */
  private readonly unchecked = computed(() => {
    const f = this.item()?.figures,
      adv = this.advSrc(),
      out: { part: OpenPart; name: string }[] = [];
    if (this.oldFigures() && (f?.incidents || f?.damage))
      out.push({
        part: 'own',
        name: f?.incidents && f?.damage ? 'the incident and damage reports' : f?.incidents ? 'the incident reports' : 'the damage reports',
      });
    if (this.canCentres() && this.evacFailed()) out.push({ part: 'centres', name: 'the people in evacuation centers' });
    if (this.canRelief() && this.reliefFailed()) out.push({ part: 'relief', name: 'the relief operations' });
    if (this.canAdvisories() && (this.advFailed() || needsLatest(adv) || adv?.status === 'unavailable'))
      out.push({ part: 'advisories', name: 'the advisories in effect' });
    return out;
  });
  protected readonly uncheckedLine = computed(() => {
    const names = listed(
      this.unchecked().map((u) => u.name),
      4,
    );
    return (
      names &&
      names[0].toUpperCase() +
        names.slice(1) +
        ' could not be checked, so ' +
        (this.stillOpen().length ? 'more' : 'something') +
        ' may still be open.'
    );
  });
  /**
   * FI-18: "Print situation now" prints one A4 page for the Mayor. Matrix S S2.69 (25 Dec 2026): everything on it is read
   * again first (the disaster, incidents, center counts, relief, advisories), so an advisory withdrawn or a signal raised
   * since the page opened is not printed as it was then. E5: when the disaster itself could not be read again, the sheet
   * says from when its figures are.
   */
  protected readonly printing = signal(false);
  protected async printSituation() {
    const it = this.item();
    if (!it || this.printing()) return;
    this.printing.set(true);
    try {
      const [ops] = await Promise.all([
        this.loadRelief(),
        this.readAgain(),
        this.canCentres() ? this.loadEvacuation() : null,
        this.loadIncidents(),
        this.loadAdvisories(),
      ]);
      // Families served, for the newest few operations (one count each; open ones first).
      const relief = ops
        ? await Promise.all(
            ops
              .slice(0, 6)
              .map(async (op) => ({ op, served: await countHandedOut(this.intakeApi, op.id, undefined, this.listsApi).catch(() => null) })),
          )
        : null;
      // Another disaster was opened meanwhile: its figures don't belong on this one's sheet.
      if (this.id() !== it.disaster.id) return;
      const asOf = this.oldFigures() ? this.serverClock.near(this.readAt) : null;
      printSheet(
        situationSheet(
          {
            item: this.item() ?? it,
            asOf,
            incidents: this.incRows(),
            incMore: this.incMore(),
            centres: this.evac(),
            centresSay: this.canCentres() ? this.evacSay() : '',
            relief,
            reliefSay: this.reliefSay(),
            ownRelief: this.ownRelief(),
            advisories:
              this.advState() === 'ok'
                ? this.advList().map((a) => ({ title: a.title, level: a.level, area: a.area_label, published_at: a.published_at }))
                : null,
            advSay: !this.canAdvisories()
              ? ''
              : this.advState() === 'latest'
                ? 'Advisories for a disaster need the latest server.'
                : this.advError() || 'The advisories could not be read.',
            advLinked: this.advLinked(),
            ownArea: this.ownArea(),
          },
          this.access.current().role,
          this.serverClock.near(),
        ),
      );
      if (asOf)
        this.toasts.info(
          'This disaster could not be read again, so the sheet says from when its figures are. Print it again when the signal is back.',
        );
    } finally {
      this.printing.set(false);
    }
  }

  /** `?then=evacuees`: the form was opened from the evacuee list import, which it returns to after the start. */
  private then: string | null = null;
  /** N5: the address asks to start a disaster (`?start=1`). */
  protected readonly askedToStart = signal(false);

  constructor() {
    const route = inject(ActivatedRoute);
    route.paramMap.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((p) => {
      // L4 (25 Dec 2026): this page is used again for the next disaster; a question, message or list left open here was the
      // last one's ("Mark as completed?" named the next disaster and still listed the first one's relief operation).
      if (p.get('id') !== this.id()) this.forget();
      this.id.set(p.get('id'));
      void this.load();
    });
    // The Response tab's own reads follow the disaster shown (and the person, for what they may open).
    const shownId = computed(() => this.item()?.disaster.id);
    effect(() => {
      const d = shownId();
      this.access.current();
      untracked(() => {
        if (!d) return;
        void this.loadIncidents();
        void this.loadAdvisories();
      });
    });
    effect(() => {
      if (this.part() === 'evacuation' && shownId()) untracked(() => void this.loadEvacuation());
    });
    // E6: what was already made is read once a completed disaster shows, and again once it is completed here.
    const ended = computed(() => (this.item()?.disaster.state === 'completed' ? shownId() : undefined));
    effect(() => {
      if (!ended()) return;
      this.access.current();
      untracked(() => void this.loadSaved());
    });
    // The Overview's old "Affected families" tab (`?tab=affected`) is the disaster's Affected people page now.
    route.queryParamMap.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((q) => {
      const id = route.snapshot.paramMap.get('id');
      if (id && q.get('tab') === 'affected' && this.opens('damage-and-needs'))
        void this.router.navigate([BASE, id, 'affected'], { replaceUrl: true });
    });
    // `?start=1` (the import's "Start a disaster record") opens the start form on the list.
    const q = route.snapshot.queryParamMap;
    this.then = q.get('then');
    if (!route.snapshot.paramMap.get('id')) {
      this.readList(q);
      keepInAddress(
        () => ({ q: this.q().trim() || null, state: this.show() === 'all' ? null : this.show() }),
        (p) => this.readList(p),
      );
    }
    this.askedToStart.set(!route.snapshot.paramMap.get('id') && q.get('start') === '1');
    if (this.askedToStart() && this.canManage()) this.openForm();
  }

  private forget() {
    this.askDone.set(false);
    this.askBack.set(null);
    this.typed.settled();
    this.endError.set('');
    this.formError.set('');
    this.sitrepTry = null;
    this.sitrepUnsure.set(false);
    this.sitrepOther.set(null);
    this.sitrepError.set('');
    this.reliefEpoch++;
    this.reliefOps.set(null);
    this.reliefSay.set('');
    this.reliefFailed.set(false);
  }
  async load() {
    const epoch = ++this.epoch;
    const id = this.id();
    if (!canReadDisasters(this.access.current())) {
      this.error.set('This page needs access to Reports & executive, Damage & needs or Incident reports.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.missing.set(false);
    try {
      if (id) {
        const it = await this.api.get(id);
        this.ends.remember(it.disaster);
        if (epoch === this.epoch) this.showRead(it);
      } else {
        const [r, sc] = await Promise.all([this.api.list(), this.readSchedule()]);
        if (epoch === this.epoch) {
          this.items.set(r.items);
          this.listRead.set(true);
          this.pinned.set(r.items.map((i) => i.disaster));
          // Hours being typed stay, with the version they were typed over: a colleague's change is said at the save.
          if (sc && !this.scheduleChanged()) this.showSchedule(sc);
        }
      }
    } catch (e) {
      if (epoch === this.epoch) {
        if (id && noSuchRecord(e)) this.missing.set(true);
        else this.error.set(describeError(e));
        if (id) this.item.set(null);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  /** Started and saved, but the next page didn't open: said on the list, with the way to it, so it isn't started twice. */
  protected readonly started = signal<Disaster | null>(null);
  /** After the start: the page the form was opened from, with the new disaster chosen, or the disaster's own page. */
  private goOn(id: string): Promise<boolean> {
    // Started from the evacuee list import ("Start a disaster record" there).
    if (this.then === 'evacuees' && this.canImport())
      return this.router.navigate(['/sakuna/imports/new'], { queryParams: { kind: 'evacuees', event: id } });
    // Started from Damage & needs ("Start a disaster record" there).
    if (this.then === 'damage' && this.opens('damage-and-needs'))
      return this.router.navigate(['/sakuna/damage-and-needs'], { queryParams: { event: id } });
    return this.router.navigate([BASE, id]);
  }
  /** The button only opens the form (28 Dec 2026: a double-click opened and closed it again); Cancel closes it. */
  protected openForm() {
    this.focusOn('dz-name');
    if (this.formOpen()) return;
    this.formError.set('');
    this.started.set(null);
    // J1 (25 Dec 2026): opened again on a later day, a start day nobody picked is today, not the day the page opened.
    const today = this.todayNow();
    this.draft.update((d) => ({ ...d, ...freshDisasterStart(d, today, true), client_uuid: crypto.randomUUID() }));
    this.formOpen.set(true);
    this.startSettled();
  }
  protected set(k: 'state', v: 'active' | 'monitoring') {
    this.draft.update((d) => ({ ...d, [k]: v }));
  }
  /** DR-1: the shared fields changed (FI-41's dropped signal level is done there). */
  protected setStart(v: DisasterStart) {
    const { name, hazard, level, started_on, year_ok, day_set } = v;
    this.draft.update((d) => ({ ...d, name, hazard, level, started_on, year_ok, day_set }));
  }
  /** Cancel goes back to the page that asked for a new disaster (Damage & needs, the evacuee list import). */
  protected cancelForm() {
    this.formOpen.set(false);
    this.tried.set(false);
    this.startSettled();
    if (this.then === 'damage' && this.opens('damage-and-needs')) void this.router.navigate(['/sakuna/damage-and-needs']);
    else if (this.then === 'evacuees' && this.canImport())
      void this.router.navigate(['/sakuna/imports/new'], { queryParams: { kind: 'evacuees' } });
    else {
      // S2: focus goes back to the button that opened the form. N5: a reload doesn't open the canceled form again.
      this.focusOn('dz-start-btn');
      if (this.askedToStart()) {
        this.askedToStart.set(false);
        void this.router.navigate([BASE], { queryParams: { start: null, then: null }, queryParamsHandling: 'merge', replaceUrl: true });
      }
    }
  }
  protected async create() {
    if (this.saving()) return;
    this.clock.tick();
    if (!this.ready()) {
      this.tried.set(true);
      document.getElementById('dz-' + firstDisasterStartError(this.errorsOf()))?.focus();
      return;
    }
    this.saving.set(true);
    this.formError.set('');
    const d = this.draft();
    try {
      const saved = await this.api.create({
        client_uuid: d.client_uuid,
        ...disasterStartBody(d),
        state: d.state,
      });
      this.formOpen.set(false);
      this.tried.set(false);
      this.draft.set(blankDraft(this.today()));
      this.startSettled();
      void this.pinned.refresh(true);
      this.toasts.success('Disaster record started: ' + saved.name + '.');
      // Its own step: the record is saved by now, so a page that doesn't open (weak line, new version) is not a failed save.
      if (await this.goOn(saved.id).catch(() => false)) return;
      this.started.set(saved);
      void this.load();
    } catch (e) {
      this.formError.set(describeError(e, FORM_LABELS));
    } finally {
      this.saving.set(false);
    }
  }
  protected async change(body: { hazard?: Hazard; level?: Level; state?: DisasterState; ended_on?: string }) {
    const it = this.item();
    if (!it || this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const saved: Disaster = await this.api.update(it.disaster.id, { expected_version: it.disaster.version, ...body });
      this.ends.remember(saved);
      void this.pinned.refresh(true);
      if (this.id() !== it.disaster.id) return;
      this.item.set({ ...it, disaster: saved });
      this.askDone.set(false);
      this.askBack.set(null);
      this.typed.settled();
      // DR-74: completing says where the final reports are, and brings them into view.
      // Matrix S S2.69: raising or lifting the signal leaves the advisories in effect as they were; one naming the old
      // signal is said here (and marked in Advisories on this page).
      const stale = body.level ? this.advList().filter((a) => a.outdated).length : 0;
      this.toasts.success(
        saved.state === 'completed' && body.state
          ? saved.name + ' completed. The final reports to file are listed below.'
          : saved.name +
              ' updated.' +
              (stale
                ? (stale === 1 ? ' 1 advisory in effect names' : ' ' + stale + ' advisories in effect name') +
                  ' the old signal: publish a new one.'
                : ''),
      );
      // The pressed button is gone once the state changed: the focus goes to the final reports, or to the state's own heading.
      if (body.state) this.focusOn(saved.state === 'completed' ? 'dz-finals' : 'dz-state-h');
      // FE-40: the signal level and state set how often a SitRep is due, so read the disaster again; keeping the old
      // SitRep line showed "Every 6 hours at Signal no. 3" until the page was reloaded.
      try {
        const fresh = await this.api.get(saved.id);
        if (this.item()?.disaster.id === saved.id && fresh.disaster.version >= saved.version) this.showRead(fresh);
      } catch {
        /* the saved disaster stays shown */
      }
    } catch (e) {
      if (this.id() !== it.disaster.id) return;
      this.askBack.set(null);
      const wrongEnd = body.state === 'completed' ? endRefusal(e) : null;
      if (wrongEnd) {
        this.endError.set(wrongEnd);
        return;
      }
      this.formError.set(describeError(e));
      void this.load();
    } finally {
      this.saving.set(false);
    }
  }
}
