import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { describeError } from '../../core/api-client';
import {
  Disaster,
  DisasterItem,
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
  STATE_LABEL,
  STATE_TONE,
  SitrepSchedule,
  TIER_LABEL,
  canGenerateSitrep,
  canMakeSitrep,
  canManageDisasters,
  canReadDisasters,
  canSetSitrepSchedule,
  opensReports,
  untilText,
} from '../../core/disasters-api';
import { canImportSakuna } from '../../core/imports-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTab, BoardTabs } from '../board/board-kit';
import { BannerFigure, PageFrame } from '../page-frame';
import { ListState } from './live-bits';
import { manilaShort } from '../../core/dates';
import { Toasts } from '../../core/toast';

export const BASE = '/sakuna/disasters';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-09-24" → "24 Sep 2026". */
export const day = (iso: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
};
/** Who sees a disaster's imported evacuee lists (the server also wants View there, for the whole municipality). */
const EVACUEE_LIST_SUBS = ['evacuee-monitoring', 'damage-and-needs', 'reports-and-executive'];
/** A disaster's tabs: its Overview and Centre teams, then today's pages the person can open (Sakuna steps 2 and 4). Incidents opens the reports linked to it (step 6). */
export function disasterViews(id: string, opens: (slug: string) => boolean, incidents: number | null = null): BoardTab[] {
  const v: BoardTab[] = [{ label: 'Overview', link: BASE + '/' + id, value: 'overview' }];
  if (opens('damage-and-needs')) v.push({ label: 'Affected people', link: BASE + '/' + id + '/affected', value: 'affected' });
  if (EVACUEE_LIST_SUBS.some(opens)) v.push({ label: 'Evacuee lists', link: BASE + '/' + id + '/evacuee-lists', value: 'evacuee-lists' });
  v.push({ label: 'Centre teams', link: BASE + '/' + id + '/teams', value: 'teams' });
  if (opens('evacuee-monitoring')) v.push({ label: 'Evacuation', link: '/sakuna/evacuee-monitoring' });
  if (opens('relief-and-logistics')) v.push({ label: 'Relief', link: '/sakuna/relief-and-logistics' });
  if (opens('damage-and-needs')) v.push({ label: 'Damage & needs', link: '/sakuna/damage-and-needs' });
  if (opens('incident-reports') || opens('command-and-response'))
    v.push({ label: 'Incidents', link: '/sakuna/incident-reports', count: incidents, ...(id ? { query: { event: id } } : {}) });
  if (opens('reports-and-executive')) v.push({ label: 'Reports', link: '/sakuna/reports-and-executive' });
  return v;
}
/** The start form's fields, for a VALIDATION_FAILED that names one. */
const FORM_LABELS = {
  '/name': 'Name',
  '/hazard': 'Kind',
  '/level': 'Signal level',
  '/state': 'State',
  '/started_on': 'Started on',
} as const;
export const shown = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString('en-PH'));
const manilaToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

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
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState],
  template: `
    @if (!id()) {
      <app-page-frame [tab]="tab" active="disasters" title="Disasters" [board]="true" [live]="true" icon="alert" [figures]="dashFigures()" [desc]="dashDesc()">
        @if (canManage()) { <button inBanner type="button" class="btn light" (click)="openForm()" [attr.aria-expanded]="formOpen()" aria-controls="dz-form"><app-icon name="plus" [size]="16" />Start a disaster record</button> }
        @if (canImport()) { <a inBanner class="btn light" routerLink="/sakuna/imports">Import past records</a> }
      </app-page-frame>
      @if (formOpen()) {
        <form id="dz-form" class="bcard form rise" (submit)="$event.preventDefault(); create()" aria-labelledby="dz-form-h">
          <div class="bhead"><h2 id="dz-form-h">Start a disaster record</h2></div>
          <div class="fgrid">
            <label class="field wide">Name<input id="dz-name" type="text" maxlength="200" required [value]="draft().name" (input)="set('name', $any($event.target).value)" placeholder="For example, Bagyong Opong" /></label>
            <label class="field">Kind<select id="dz-hazard" (change)="set('hazard', $any($event.target).value)">@for (h of hazards; track h) { <option [value]="h" [selected]="h === draft().hazard">{{ hazardLabel[h] }}</option> }</select></label>
            <label class="field">Signal level<select id="dz-level" (change)="set('level', $any($event.target).value)">@for (l of levels; track l) { <option [value]="l" [selected]="l === draft().level">{{ levelLabel[l] }}</option> }</select></label>
            <label class="field">Started on<input id="dz-start" type="date" required [max]="today" [value]="draft().started_on" (input)="set('started_on', $any($event.target).value)" /></label>
            <div class="field states" role="radiogroup" aria-labelledby="dz-state-l"><span id="dz-state-l">State</span>
              <span class="opts">
                <label class="check"><input type="radio" name="dz-state" value="active" [checked]="draft().state === 'active'" (change)="set('state', 'active')" />Active</label>
                <label class="check"><input type="radio" name="dz-state" value="monitoring" [checked]="draft().state === 'monitoring'" (change)="set('state', 'monitoring')" />Monitoring</label>
              </span>
            </div>
          </div>
          @if (formError()) { <p class="note bad" role="alert">{{ formError() }}</p> }
          <div class="bfoot"><button type="button" class="btn" (click)="formOpen.set(false)">Cancel</button><button type="submit" class="btn primary" [disabled]="saving() || !ready()">Start disaster record</button></div>
        </form>
      }
      <app-list-state [loading]="busy()" [error]="error()" [count]="items().length" what="disasters" empty="No disasters are recorded yet." (retry)="load()" />
      @if (current().length) {
        <div class="cards" role="list" aria-label="Active and monitoring disasters">
          @for (i of current(); track i.disaster.id) {
            <article class="bcard dcard rise" role="listitem">
              <div class="row"><h2><a [routerLink]="[base, i.disaster.id]">{{ i.disaster.name }}</a></h2>
                <span [class]="'tag ' + levelTone(i.disaster.level)">{{ levelLabel[i.disaster.level] }}</span><span [class]="'tag ' + stateTone[i.disaster.state]">{{ stateLabel[i.disaster.state] }}</span></div>
              <p class="bnote">{{ hazardLabel[i.disaster.hazard] }} · started {{ day(i.disaster.started_on) }}</p>
              <dl class="mini">
                <div><dt>Families affected</dt><dd>{{ shown(i.figures.damage?.families) }}</dd></div>
                <div><dt>People affected</dt><dd>{{ shown(i.figures.damage?.people) }}</dd></div>
                <div><dt>Open incidents</dt><dd>{{ shown(i.figures.incidents?.open) }}</dd></div>
                <div><dt>Damage reports</dt><dd>{{ i.figures.damage ? i.figures.damage.validated + ' of ' + i.figures.damage.assessments : '–' }}</dd></div>
              </dl>
              @if (onLists(i); as ev) {
                <p class="recorded"><a [routerLink]="[base, i.disaster.id, 'evacuee-lists']">{{ familiesText(ev.families) }} · {{ peopleText(ev.people) }}</a><span class="bnote"> on imported evacuee lists</span></p>
              }
              @if (i.sitrep?.next_due_at; as due) {
                <p [class]="'due ' + (i.sitrep!.overdue ? 'late' : '')">{{ i.sitrep!.overdue ? 'SitRep overdue, due ' + until(due) : 'Next SitRep ' + until(due) + ', at ' + short(due) }} · every {{ hours(i.sitrep!.every_hours) }}</p>
              }
              <div class="bfoot"><a class="btn primary" [routerLink]="[base, i.disaster.id]">Open</a></div>
            </article>
          }
        </div>
      }
      @if (schedule(); as sc) {
        <section class="bcard rise" aria-labelledby="dz-sched-h">
          <div class="bhead"><div><h2 id="dz-sched-h">SitRep schedule</h2><p class="bnote">How often a situation report is due while a disaster is open</p></div></div>
          <form class="sched" (submit)="$event.preventDefault(); saveSchedule()">
            @for (t of tiers; track t) {
              <label class="field">{{ tierLabel[t] }}
                <span class="hrs"><input [id]="'dz-h-' + t" type="number" min="1" max="48" step="1" [disabled]="!canSetSchedule()" [value]="hoursDraft()[t]" (input)="setHours(t, $any($event.target).value)" /><span>{{ hoursDraft()[t] === 1 ? 'hour' : 'hours' }}</span></span>
              </label>
            }
            @if (canSetSchedule()) { <button type="submit" class="btn primary" [disabled]="saving() || !scheduleChanged() || !scheduleValid()">Save schedule</button> }
          </form>
          @if (scheduleError()) { <p class="note bad" role="alert">{{ scheduleError() }}</p> }
          @if (!canSetSchedule()) { <p class="bnote">The MDRRMO head and the Super Admin set these.</p> }
        </section>
      }
      @if (done().length) {
        <section class="bcard rise" aria-labelledby="dz-done-h">
          <div class="bhead"><h2 id="dz-done-h">Completed disasters</h2><span class="bnote">{{ done().length }}</span></div>
          <div class="scroll-x" tabindex="0" aria-label="Completed disasters; scroll sideways if needed"><table><caption class="sr-only">Completed disasters</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Dates</th><th scope="col" class="num">Families affected</th>@if (listsShown()) { <th scope="col" class="num">Families on imported evacuee lists</th> }<th scope="col" class="num">Incidents</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>@for (i of done(); track i.disaster.id) {
              <tr><td>{{ i.disaster.name }}</td><td>{{ day(i.disaster.started_on) }} to {{ day(i.disaster.ended_on) }}</td>
                <td class="num">{{ shown(i.figures.damage?.families) }}</td>
                @if (listsShown()) { <td class="num">@if (onLists(i); as ev) { <a [routerLink]="[base, i.disaster.id, 'evacuee-lists']">{{ shown(ev.families) }}</a> } @else { {{ shown(i.figures.evacuees_recorded?.families) }} }</td> }
                <td class="num">{{ shown(i.figures.incidents?.total) }}</td>
                <td><a [routerLink]="[base, i.disaster.id]">Open</a></td></tr>
            }</tbody>
          </table></div>
        </section>
      }
    } @else {
      @if (item(); as it) {
        <app-page-frame [tab]="tab" active="disasters" [title]="it.disaster.name" [board]="true" [live]="true" icon="alert" [figures]="figures()" [desc]="desc()" />
        <app-board-tabs label="Disaster views" [tabs]="views()" selected="overview" />
        <div class="bsplit">
          <div class="col">
            @if (it.sitrep; as sr) {
              <section class="bcard rise d1" aria-labelledby="dz-sr-h">
                <div class="bhead"><div><h2 id="dz-sr-h">SitReps</h2><p class="bnote">@if (sr.every_hours) { Every {{ hours(sr.every_hours) }} at {{ levelLabel[it.disaster.level] }}{{ it.disaster.state === 'monitoring' ? ' (monitoring)' : '' }} } @else { None due: this disaster is completed }</p></div>
                  @if (canMake()) { <button type="button" class="btn primary" [disabled]="saving()" (click)="makeSitrep()">Generate SitRep</button> }</div>
                @if (sr.next_due_at; as due) {
                  <p [class]="'due big ' + (sr.overdue ? 'late' : '')" role="status">{{ sr.overdue ? 'Overdue: SitRep ' + (sr.count + 1) + ' was due ' + until(due) + ', at ' + short(due) : 'SitRep ' + (sr.count + 1) + ' is due ' + until(due) + ', at ' + short(due) }}</p>
                }
                @if (sr.reports.length) {
                  <ol class="timeline">@for (r of sr.reports; track r.id) {
                    <li>@if (r.kind === 'sitrep') { <a [routerLink]="[base, it.disaster.id, 'sitreps', r.id]">SitRep {{ r.number }}</a> } @else { <a routerLink="/sakuna/reports-and-executive/library" [queryParams]="{ snapshot: r.id }">SitRep {{ r.number }}</a> }<span>{{ short(r.created_at) }}</span></li>
                  }</ol>
                } @else { <p class="bempty">No SitRep is filed for this disaster yet.</p> }
                @if (sitrepError()) { <p class="note bad" role="alert">{{ sitrepError() }}</p> }
                @if (canGenerate() && it.disaster.state !== 'completed') { <p class="bnote">A SitRep saves this disaster’s own figures now. For a fuller report, <a routerLink="/sakuna/reports-and-executive/situation" [queryParams]="{ event: it.disaster.id, from: sr.last_at ?? it.disaster.created_at }">build a situation report</a>.</p> }
              </section>
            }
            <section class="bcard rise d1" aria-labelledby="dz-dmg-h">
              <div class="bhead"><div><h2 id="dz-dmg-h">Affected families by barangay</h2><p class="bnote">From validated damage assessments</p></div></div>
              @if (it.figures.damage; as d) {
                @if (d.by_barangay.length) {
                  <ul class="bars">@for (b of d.by_barangay; track b.barangay) {
                    <li><span class="bn">{{ b.barangay }}</span><span class="track" aria-hidden="true"><i [style.width.%]="share(b.families)"></i></span><span class="bv">{{ shown(b.families) }}</span></li>
                  }</ul>
                } @else { <p class="bempty">No validated damage assessments for this disaster yet.</p> }
              } @else { <p class="bempty">Damage figures need Damage &amp; needs access.</p> }
            </section>
            <section class="bcard rise d2" aria-labelledby="dz-inc-h">
              <div class="bhead"><div><h2 id="dz-inc-h">Incidents linked to this disaster</h2><p class="bnote">By barangay; open ones are not closed yet</p></div></div>
              @if (it.figures.incidents; as inc) {
                @if (inc.by_barangay.length) {
                  <ul class="rows">@for (b of inc.by_barangay; track b.barangay) {
                    <li><span class="bn">{{ b.barangay }}</span><span class="bv">{{ b.open }} open · {{ b.total }} in all</span></li>
                  }</ul>
                } @else { <p class="bempty">No incident reports are linked to this disaster yet.</p> }
              } @else { <p class="bempty">Incident figures need Incident reports access.</p> }
            </section>
          </div>
          <aside class="bcard bpanel rise d3" aria-labelledby="dz-state-h">
            <h2 id="dz-state-h">Signal level and state</h2>
            <p class="tags"><span [class]="'tag ' + levelTone(it.disaster.level)">{{ levelLabel[it.disaster.level] }}</span><span [class]="'tag ' + stateTone[it.disaster.state]">{{ stateLabel[it.disaster.state] }}</span></p>
            <p class="bnote">{{ hazardLabel[it.disaster.hazard] }} · started {{ day(it.disaster.started_on) }}@if (it.disaster.ended_on) { · ended {{ day(it.disaster.ended_on) }}}@if (it.disaster.source) { · source: {{ it.disaster.source }}}</p>
            @if (canManage()) {
              <label class="field">Change signal level<select id="dz-level-edit" [disabled]="saving()" (change)="change({ level: $any($event.target).value })">@for (l of levels; track l) { <option [value]="l" [selected]="l === it.disaster.level">{{ levelLabel[l] }}</option> }</select></label>
              <div class="acts">
                @if (it.disaster.state !== 'active') { <button type="button" class="btn" [disabled]="saving()" (click)="change({ state: 'active' })">Mark as active</button> }
                @if (it.disaster.state !== 'monitoring') { <button type="button" class="btn" [disabled]="saving()" (click)="change({ state: 'monitoring' })">Mark as monitoring</button> }
                @if (it.disaster.state !== 'completed') { <button type="button" class="btn" [disabled]="saving()" (click)="change({ state: 'completed' })">Mark as completed</button> }
              </div>
              @if (formError()) { <p class="note bad" role="alert">{{ formError() }}</p> }
            }
            <h2 class="sub">People in evacuation centres</h2>
            <p class="bnote">People in centres are counted for the whole municipality, not per disaster.</p>
            @if (opens('centre-profiles') || opens('evacuation-centres')) { <a routerLink="/sakuna/evacuation-centres">See today’s counts in Evacuation centres</a> }
            @if (it.figures.evacuees_recorded; as ev) { @if (ev.families > 0 || ev.people > 0) {
              <h2 class="sub">Evacuees on record</h2>
              <p class="recorded"><a [routerLink]="[base, it.disaster.id, 'evacuee-lists']">{{ familiesText(ev.families) }} · {{ peopleText(ev.people) }}</a><span class="bnote"> on imported evacuee lists</span></p>
            } }
          </aside>
        </div>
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
    .dcard { display: flex; flex-direction: column; gap: var(--s-2); }
    .dcard .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    .dcard h2 { font-size: var(--fs-lg); margin: 0; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .dcard h2 a { color: var(--ink); text-decoration: none; } .dcard h2 a:hover { text-decoration: underline; }
    .mini { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-2); margin: 0; }
    .mini div { background: var(--paper); border-radius: var(--r-md); padding: var(--s-2); min-width: 0; }
    .mini dt { font-size: var(--fs-2xs); color: var(--muted); } .mini dd { margin: 0; font-size: var(--fs-lg); font-weight: 600; font-variant-numeric: tabular-nums; }
    .form .fgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); gap: var(--s-3); }
    .form .wide { grid-column: 1 / -1; }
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
    .bpanel h2.sub { margin-top: var(--s-3); font-size: var(--fs-md); }
    .recorded { margin: 0; font-size: var(--fs-sm); } .recorded a { font-weight: 600; font-variant-numeric: tabular-nums; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .due { margin: 0; font-size: var(--fs-xs); color: var(--gold-800); background: var(--gold-50); border-radius: var(--r-md); padding: var(--s-1) var(--s-2); }
    .due.late { color: var(--rose); background: var(--rose-50); font-weight: 600; }
    .due.big { font-size: var(--fs-sm); padding: var(--s-2) var(--s-3); }
    .timeline { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .timeline li { display: flex; flex-direction: column; gap: var(--s-0); border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); color: var(--muted); }
    .timeline a { font-weight: 600; color: var(--ink); }
    .sched { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-3); }
    .sched .field { flex: 1 1 12rem; }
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
  protected readonly today = manilaToday();
  protected readonly hazards = HAZARDS;
  protected readonly levels = LEVELS;
  protected readonly hazardLabel = HAZARD_LABEL;
  protected readonly levelLabel = LEVEL_LABEL;
  protected readonly stateLabel = STATE_LABEL;
  protected readonly stateTone = STATE_TONE;
  protected readonly levelTone = LEVEL_TONE;

  protected readonly id = signal<string | null>(null);
  protected readonly items = signal<DisasterItem[]>([]);
  protected readonly item = signal<DisasterItem | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly saving = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly formError = signal('');
  protected readonly draft = signal({
    client_uuid: '',
    name: '',
    hazard: 'typhoon' as Hazard,
    level: 'none' as Level,
    state: 'active' as 'active' | 'monitoring',
    started_on: manilaToday(),
  });
  private epoch = 0;

  protected readonly canManage = computed(() => canManageDisasters(this.access.current()));
  /** Historical imports: past disasters, incident reports and evacuee lists (Sakuna Import records). */
  protected readonly canImport = computed(() => canImportSakuna(this.access.current()));
  protected readonly canSetSchedule = computed(() => canSetSitrepSchedule(this.access.current()));
  protected readonly canGenerate = computed(() => canGenerateSitrep(this.access.current()));
  /** Sakuna step 5b: generate the disaster's own SitRep in one click (the server's canGenerateSitrep). */
  protected readonly canMake = computed(() => canMakeSitrep(this.access.current()));
  protected readonly sitrepError = signal('');
  protected async makeSitrep() {
    const it = this.item();
    if (!it || this.saving()) return;
    this.saving.set(true);
    this.sitrepError.set('');
    try {
      const s = await this.api.createSitrep(it.disaster.id, crypto.randomUUID());
      this.toasts.success('SitRep generated for ' + it.disaster.name + '.');
      await this.router.navigate([BASE, it.disaster.id, 'sitreps', s.id]);
    } catch (e) {
      this.sitrepError.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  protected readonly tiers = ['highest', 'middle', 'monitoring'] as const;
  protected readonly tierLabel = TIER_LABEL;
  protected readonly until = (iso: string) => untilText(iso);
  protected readonly short = manilaShort;
  protected hours(h: number | null) {
    return h === 1 ? '1 hour' : `${h} hours`;
  }
  protected readonly schedule = signal<SitrepSchedule | null>(null);
  protected readonly hoursDraft = signal<Record<'highest' | 'middle' | 'monitoring', number>>({ highest: 1, middle: 6, monitoring: 12 });
  protected readonly scheduleError = signal('');
  protected readonly scheduleChanged = computed(() => {
    const s = this.schedule(),
      d = this.hoursDraft();
    return !!s && (s.highest_hours !== d.highest || s.middle_hours !== d.middle || s.monitoring_hours !== d.monitoring);
  });
  protected readonly scheduleValid = computed(() =>
    Object.values(this.hoursDraft()).every((h) => Number.isInteger(h) && h >= 1 && h <= 48),
  );
  protected setHours(t: 'highest' | 'middle' | 'monitoring', v: string) {
    this.hoursDraft.update((d) => ({ ...d, [t]: Number(v) }));
  }
  private showSchedule(s: SitrepSchedule) {
    this.schedule.set(s);
    this.hoursDraft.set({ highest: s.highest_hours, middle: s.middle_hours, monitoring: s.monitoring_hours });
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
      this.scheduleError.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  protected readonly ready = computed(() => {
    const d = this.draft();
    return !!d.name.trim() && !!d.started_on && d.started_on <= this.today;
  });
  protected readonly current = computed(() => this.items().filter((i) => i.disaster.state !== 'completed'));
  protected readonly activeCount = computed(() => this.current().filter((i) => i.disaster.state === 'active').length);
  protected readonly done = computed(() => this.items().filter((i) => i.disaster.state === 'completed'));
  protected opens(slug: string) {
    return canOpenSub(this.access.current(), 'sakuna', slug);
  }

  protected readonly dashDesc = computed(() => {
    const a = this.current().filter((i) => i.disaster.state === 'active').length,
      m = this.current().length - a;
    return a || m ? `${a} active, ${m} monitoring. Open a disaster to see its figures.` : 'No disaster is active now.';
  });
  private total(pick: (i: DisasterItem) => number | null | undefined) {
    const v = this.current()
      .map(pick)
      .filter((x): x is number => typeof x === 'number');
    return v.length ? v.reduce((a, b) => a + b, 0).toLocaleString('en-PH') : '–';
  }
  protected readonly dashFigures = computed<BannerFigure[]>(() => [
    { value: String(this.activeCount()), label: this.activeCount() === 1 ? 'active disaster' : 'active disasters', tone: 'danger' },
    { value: this.total((i) => i.figures.damage?.families), label: 'families affected' },
    { value: this.total((i) => i.figures.incidents?.open), label: 'open incidents' },
  ]);
  protected readonly desc = computed(() => {
    const d = this.item()?.disaster;
    if (!d) return '';
    return `${HAZARD_LABEL[d.hazard]} · ${LEVEL_LABEL[d.level]} · ${STATE_LABEL[d.state]} · started ${day(d.started_on)}${d.ended_on ? ', ended ' + day(d.ended_on) : ''}`;
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    const f = this.item()?.figures;
    if (!f) return [];
    return [
      { value: shown(f.damage?.families), label: 'families affected' },
      { value: shown(f.damage?.people), label: 'people affected' },
      { value: f.incidents ? `${f.incidents.open}` : '–', label: 'open incidents' },
      { value: f.damage ? `${f.damage.validated} of ${f.damage.assessments}` : '–', label: 'damage reports validated' },
      ...(f.evacuees_recorded && f.evacuees_recorded.families > 0
        ? [{ value: shown(f.evacuees_recorded.families), label: 'families on imported evacuee lists' }]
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
  protected peopleText(n: number) {
    return shown(n) + (n === 1 ? ' person' : ' people');
  }
  protected readonly views = computed<BoardTab[]>(() =>
    disasterViews(this.id() ?? '', (slug) => this.opens(slug), this.item()?.figures.incidents?.total ?? null),
  );
  protected share(v: number | null) {
    const max = Math.max(1, ...(this.item()?.figures.damage?.by_barangay ?? []).map((b) => b.families ?? 0));
    return Math.round(((v ?? 0) / max) * 100);
  }

  /** `?then=evacuees`: the form was opened from the evacuee list import, which it returns to after the start. */
  private then: string | null = null;

  constructor() {
    const route = inject(ActivatedRoute);
    route.paramMap.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((p) => {
      this.id.set(p.get('id'));
      void this.load();
    });
    // `?start=1` (the import's "Start a disaster record") opens the start form on the list.
    const q = route.snapshot.queryParamMap;
    this.then = q.get('then');
    if (!route.snapshot.paramMap.get('id') && q.get('start') === '1' && this.canManage()) this.openForm();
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
    try {
      if (id) {
        const it = await this.api.get(id);
        if (epoch === this.epoch) this.item.set(it);
      } else {
        const me = this.access.current();
        const [r, sc] = await Promise.all([
          this.api.list(),
          opensReports(me) || canSetSitrepSchedule(me) ? this.api.schedule().catch(() => null) : Promise.resolve(null),
        ]);
        if (epoch === this.epoch) {
          this.items.set(r.items);
          this.pinned.set(r.items.map((i) => i.disaster));
          if (sc) this.showSchedule(sc);
        }
      }
    } catch (e) {
      if (epoch === this.epoch) {
        this.error.set(describeError(e));
        if (id) this.item.set(null);
      }
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected openForm() {
    this.formError.set('');
    if (!this.formOpen()) this.draft.update((d) => ({ ...d, client_uuid: crypto.randomUUID() }));
    this.formOpen.set(!this.formOpen());
  }
  protected set<K extends 'name' | 'hazard' | 'level' | 'state' | 'started_on'>(k: K, v: string) {
    this.draft.update((d) => ({ ...d, [k]: v }));
  }
  protected async create() {
    if (!this.ready() || this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    const d = this.draft();
    try {
      const saved = await this.api.create({
        client_uuid: d.client_uuid,
        name: d.name.trim(),
        hazard: d.hazard,
        level: d.level,
        state: d.state,
        started_on: d.started_on,
      });
      this.formOpen.set(false);
      this.draft.set({ client_uuid: '', name: '', hazard: 'typhoon', level: 'none', state: 'active', started_on: manilaToday() });
      void this.pinned.refresh(true);
      this.toasts.success('Disaster record started: ' + saved.name + '.');
      // Started from the evacuee list import ("Start a disaster record" there): back to that import, with this disaster chosen.
      if (this.then === 'evacuees' && this.canImport())
        await this.router.navigate(['/sakuna/imports/new'], { queryParams: { kind: 'evacuees', event: saved.id } });
      else await this.router.navigate([BASE, saved.id]);
    } catch (e) {
      this.formError.set(describeError(e, FORM_LABELS));
    } finally {
      this.saving.set(false);
    }
  }
  protected async change(body: { level?: Level; state?: DisasterState }) {
    const it = this.item();
    if (!it || this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const saved: Disaster = await this.api.update(it.disaster.id, { expected_version: it.disaster.version, ...body });
      this.item.set({ ...it, disaster: saved });
      void this.pinned.refresh(true);
      this.toasts.success(saved.name + ' updated.');
      // FE-40: the signal level and state set how often a SitRep is due, so read the disaster again; keeping the old
      // SitRep line showed "Every 6 hours at Signal no. 3" until the page was reloaded.
      try {
        const fresh = await this.api.get(saved.id);
        if (this.item()?.disaster.id === saved.id && fresh.disaster.version >= saved.version) this.item.set(fresh);
      } catch {
        /* the saved disaster stays shown */
      }
    } catch (e) {
      this.formError.set(describeError(e));
      void this.load();
    } finally {
      this.saving.set(false);
    }
  }
}
