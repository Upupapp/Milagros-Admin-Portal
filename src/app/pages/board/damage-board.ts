import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import {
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
} from '../../core/damage-api';
import { tabByKey } from '../../core/nav';
import { Icon } from '../../core/ui';
import { DamageEventForm } from '../live/damage-event-form';
import { ListState } from '../live/live-bits';
import { OfficeAssignmentHint } from '../live/office-access';
import { InfoTip } from '../info-tip';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { DamageSummary } from './damage-summary';
import { dateTime, timeOfDay } from '../../core/dates';
import { DAMAGE_STATUS } from '../../core/status';
import { canManageDisasters } from '../../core/disasters-api';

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
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, DamageSummary, DamageEventForm, OfficeAssignmentHint, InfoTip],
  template: `
    <app-page-frame [tab]="tab" active="damage-and-needs" title="Damage & needs" [board]="true" [live]="true" icon="home" [figures]="figures()" [desc]="desc">
      <div bannerAside class="add">
        <!-- Test matrix A (23 Dec 2026): who may do both gets both, so a new disaster is never hidden behind Assessment. -->
        @if (canCapture() && events().length) { <a class="btn light" [routerLink]="[base, 'capture']" [queryParams]="eventId() ? { event: eventId() } : {}"><app-icon name="plus" [size]="16" />Assessment</a> }
        @if (canStartDisaster() && events().length) { <a class="btn light" routerLink="/sakuna/disasters" [queryParams]="{ start: 1, then: 'damage' }"><app-icon name="plus" [size]="16" />New disaster</a> }
        @else if (!canCapture() && canAddEvent() && events().length) { <button type="button" class="btn light" [attr.aria-expanded]="adding()" (click)="adding.set(!adding())"><app-icon name="plus" [size]="16" />New disaster</button> }
      </div>
    </app-page-frame>
    <!-- One bar per page (owner, 11 Dec 2026): the two tabs are the bar; the dropdowns sit at the end of its row. -->
    <div class="viewrow">
      <app-board-tabs label="Damage views" [tabs]="views()" [selected]="view()" />
      @if (canView() && events().length) {
        <div class="vfields">
          @if (view() === 'summary' && aggregate()) {
            <span class="asof"><app-info about="the summary"><p>Only validated reports count. Totals are what each barangay reported, so a family may be counted twice. Kinds of damage can overlap, so use the total cost as a guide.@if (noAmount(); as n) { No amount given: {{ n }}. }</p></app-info><span [title]="when(aggregate()!.cutoff)">As of {{ clock(aggregate()!.cutoff) }}</span>
              <button type="button" class="again" aria-label="Refresh the summary" [disabled]="busy()" (click)="refresh()"><app-icon name="rotate" [size]="16" /></button></span>
          }
          <label class="vfield"><span>Disaster</span><select aria-label="Disaster event" (change)="pickEvent($any($event.target).value)">@for (e of events(); track e.id) { <option [value]="e.id" [selected]="e.id === eventId()">{{ e.name }}</option> }</select></label>
          @if (view() === 'board' && tiles().length) { <app-board-tabs field="Status" label="Filter by status" [tabs]="statusChips()" [(selected)]="status" /> }
        </div>
      }
    </div>
    @if (adding() && canAddEvent()) { <app-damage-event-form (closed)="adding.set(false)" (added)="eventAdded($event)" /> }
    @if (canView() && !busy() && !error() && !events().length) {
      @if (!adding()) {
      <section class="bcard noevent" role="status">
        <span class="ic"><app-icon name="home" [size]="22" /></span>
        <h2>No disaster event yet</h2>
        <p class="bnote">Damage assessments are filed under a disaster event.{{ canAddEvent() ? '' : ' Municipal staff add it.' }}</p>
        <!-- Connected modules (23 Dec 2026): someone who can start a disaster record does it on Disasters (with its kind
             and signal level) and comes back here with it chosen; the short form stays for the others. -->
        @if (canStartDisaster()) { <a class="btn primary" routerLink="/sakuna/disasters" [queryParams]="{ start: 1, then: 'damage' }">Start a disaster record</a> }
        @else if (canAddEvent()) { <button type="button" class="btn primary" (click)="adding.set(true)">Start a disaster record</button> }
      </section>
      }
    } @else if (canView() && view() === 'summary') {
      @if (aggregate(); as s) {
        <app-damage-summary [barangays]="context()?.barangays ?? []" [rows]="rows()" [aggregate]="s" [owners]="owners()" />
      } @else {
        <section class="bcard"><app-list-state [loading]="busy()" [error]="error() || sumError()" [count]="0" what="totals" empty="The totals did not load." (retry)="load()" /></section>
      }
    } @else if (canView()) {
      <div class="bsplit">
        <div class="col">
          <section class="bcard rise d1" aria-labelledby="dw-h" [attr.aria-busy]="busy()">
            <div class="bhead"><div><h2 id="dw-h">Where the damage is</h2><p class="bnote">Color is families affected.</p></div>
            </div>
            <app-list-state [loading]="busy()" [error]="error()" [count]="tiles().length" what="barangays" empty="No barangays are in your damage assignment." (retry)="load()" />
            @if (tiles().length) {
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
                <ul class="needs">@for (n of r.data.needs; track $index) { <li><span>{{ n.description || 'Need not described' }}</span><span class="bnote">{{ n.quantity ?? 'Not recorded' }} {{ n.unit }}</span></li> }</ul>
              } @else { <p class="bnote">No needs reported.</p> }
              <p class="bnote">{{ r.data.evidence_ids.length ? r.data.evidence_ids.length + ' original file' + (r.data.evidence_ids.length === 1 ? '' : 's') + ' attached' : 'No original files attached.' }}</p>
              <div class="bfoot pair">
                @if (r.status === 'submitted' && canReview()) {
                  <a class="btn primary" [routerLink]="[base, 'review', r.id]">Review<app-icon name="arrow" [size]="16" /></a>
                } @else if (r.status === 'submitted') {
                  <span class="bnote">Waiting for municipal review.</span>
                }
                <a class="btn" [routerLink]="[base, 'capture', r.id]">Open</a>
              </div>
            } @else {
              <h2>{{ t.name }}</h2>
              <p class="bempty">No report yet. Check that the barangay is safe and not just out of signal.</p>
              @if (canCapture()) { <div class="bfoot"><a class="btn primary" [routerLink]="[base, 'capture']" [queryParams]="eventId() ? { barangay: t.id, event: eventId() } : { barangay: t.id }"><app-icon name="plus" [size]="16" />Assessment<span class="sr-only"> for {{ t.name }}</span></a></div> }
            }
          } @else {
            <p class="bempty">Select a barangay to see its report.</p>
          }
        </aside>
      </div>
      @if (!busy() && !error()) {
        <section class="bcard rise d3" aria-labelledby="dl-h">
          <div class="bhead"><h2 id="dl-h">Assessments</h2>
            @if (rows().length) { <div class="bsearch find"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search barangay" aria-label="Search barangay" [value]="query()" (input)="query.set($any($event.target).value)" /></div> }
          </div>
          @if (listed().length) {
            <table class="list">
              <caption><span class="sr-only">Assessments, the ones waiting for review first</span></caption>
              <thead><tr><th scope="col">Barangay</th><th scope="col">Families</th><th scope="col">People</th><th scope="col">Houses damaged</th><th scope="col">Updated</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
              <tbody>
                @for (r of shortList(); track r.id) {
                  <tr [class.hot]="r.status === 'submitted'">
                    <th scope="row">{{ r.barangay }}</th><td class="f">{{ r.data.families ?? '–' }}<span class="w"> families</span></td><td class="x">{{ r.data.people ?? '–' }}</td><td class="x">{{ houseCount(r) }}</td><td class="x">{{ when(r.updated_at) }}</td>
                    <td class="st"><span [class]="'tag ' + tone(r.status)">{{ label(r.status) }}</span></td>
                    <td class="go">@if (r.status === 'submitted' && canReview()) { <a class="btn small primary" [routerLink]="[base, 'review', r.id]" [attr.aria-label]="'Review ' + r.barangay">Review</a> } @else { <a class="btn small" [routerLink]="[base, 'capture', r.id]" [attr.aria-label]="'Open ' + r.barangay">Open</a> }</td>
                  </tr>
                }
              </tbody>
            </table>
            @if (listed().length > shortList().length) { <button type="button" class="btn small all" (click)="showAll.set(true)">Show all {{ listed().length }}</button> }
          } @else if (rows().length) {
            <p class="bempty" role="status">No assessment matches.</p>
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
    app-page-frame { --btext: 13rem; } .add { margin-left: auto; display: flex; flex-wrap: wrap; gap: var(--s-2); } .add .btn { font-weight: 600; }
    .asof { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .again { display: inline-grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: var(--r-pill); background: transparent; color: var(--brand-700); cursor: pointer; } .again:hover { background: var(--brand-50); } .again:disabled { opacity: .5; cursor: default; }
    /* The map and the barangay's panel end level, so no empty space is left under the shorter one. */
    .bsplit { align-items: stretch; } .col > .bcard { flex: 1; } .bpanel { position: static; align-self: stretch; } .bpanel .bfoot { margin-top: auto; }
    .find { flex: 0 1 16rem; } .find input { min-height: var(--ctl); }
    .list { width: 100%; border-collapse: collapse; } .list th, .list td { padding: var(--s-2) var(--s-3); text-align: left; font-size: var(--fs-md); color: var(--text); font-variant-numeric: tabular-nums; }
    .list thead th { font-size: var(--fs-xs); font-weight: 500; color: var(--muted); } .list tbody th { font-weight: 600; color: var(--ink); } .list tbody tr > * { border-top: 1px solid var(--line); }
    .list .hot { background: var(--brand-50); } .list .go { width: 1%; } .list .go .btn { min-width: 5.5rem; justify-content: center; } .list .w { display: none; } .all { align-self: center; }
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
})
export class DamageBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(DamageApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  protected readonly when = dateTime;
  protected readonly clock = timeOfDay;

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

  private readonly asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('view'))));
  /** Sakuna review (23 Dec 2026): a disaster page's Damage & needs tab opens on that disaster (`?event=`). */
  private readonly askedEvent = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => q.get('event') ?? '')));
  /** The open tab; a person who may not consolidate always gets the Overview. */
  protected readonly view = computed(() => (this.asked() === 'summary' && this.canSummary() ? 'summary' : 'board'));
  protected readonly context = signal<DamageContext | null>(null);
  protected readonly events = signal<DamageEvent[]>([]);
  protected readonly eventId = signal('');
  protected readonly rows = signal<DamageAssessment[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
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
  readonly aggregate = signal<DamageAggregate | null>(null);
  protected readonly sumError = signal('');
  protected readonly owners = signal<Record<string, string>>({});
  private epoch = 0;

  protected readonly event = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);
  protected readonly tiles = computed<Tile[]>(() => {
    const by = new Map(this.rows().map((r) => [r.barangay_id, r]));
    return (this.context()?.barangays ?? []).map((b) => ({ id: b.id, name: b.name, row: by.get(b.id) ?? null }));
  });
  protected readonly picked = computed(() => (this.events().length ? (this.tiles().find((t) => t.id === this.pickedId()) ?? null) : null));
  protected readonly waiting = computed(() =>
    this.rows()
      .filter((r) => r.status === 'submitted')
      .sort((a, b) => (b.data.families ?? -1) - (a.data.families ?? -1)),
  );
  protected readonly views = computed<BoardTab[]>(() => [
    { label: 'Overview', link: BASE, value: 'board', count: this.waiting().length || null },
    ...(this.canSummary() ? [{ label: 'Summary', link: BASE, query: { view: 'summary' }, value: 'summary' }] : []),
  ]);
  protected readonly statusChips = computed<BoardTab[]>(() => [
    { label: 'All reports', value: 'all', count: this.rows().length },
    ...STATUSES.map((s) => ({ label: DAMAGE_STATUS[s].label, value: s, count: this.rows().filter((r) => r.status === s).length })),
  ]);
  /** The list: waiting for review first, then to correct, drafts and validated; the most families first in each. */
  protected readonly listed = computed(() => {
    const order = ['submitted', 'correction', 'draft', 'validated'],
      q = this.query().trim().toLowerCase();
    return this.rows()
      .filter((r) => (this.status() === 'all' || r.status === this.status()) && r.barangay.toLowerCase().includes(q))
      .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (b.data.families ?? -1) - (a.data.families ?? -1));
  });
  protected readonly shortList = computed(() => (this.showAll() ? this.listed() : this.listed().slice(0, SHORT_LIST)));
  /** No figures until there is an event to count for. */
  protected readonly figures = computed<BannerFigure[]>(() => (this.events().length ? damageFigures(this.rows()) : []));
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
      if (this.busy()) return;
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
    this.aggregate.set(null);
    this.sumError.set('');
    this.owners.set({});
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    try {
      const [context, events] = await Promise.all([this.api.context(), allDamageEvents(this.api)]);
      if (epoch !== this.epoch) return;
      this.context.set(context);
      this.events.set(events);
      this.eventId.set(events.some((e) => e.id === keep) ? keep : (events[0]?.id ?? ''));
      if (this.eventId()) await this.loadRows(epoch);
    } catch (e) {
      if (epoch === this.epoch) this.error.set(damageError(e));
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  private async loadRows(epoch: number) {
    const event = this.eventId(),
      rows = await allDamageAssessments(this.api, event);
    if (epoch === this.epoch && event === this.eventId()) this.rows.set(rows);
  }

  async pickEvent(id: string) {
    this.eventId.set(id);
    this.pickedId.set('');
    this.showAll.set(false);
    await this.refresh();
  }

  /** The chosen event's reports again; on Summary its totals follow them. The old totals go first, so they never stand
   *  beside a failed read. */
  async refresh() {
    const epoch = ++this.epoch;
    this.rows.set([]);
    this.aggregate.set(null);
    this.sumError.set('');
    this.error.set('');
    this.busy.set(true);
    try {
      await this.loadRows(epoch);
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
      void this.nameOwners(sum, current);
    } catch (e) {
      if (current()) this.sumError.set(damageError(e));
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  /** Who follows up each need, by name. The totals stand without the names, so a failed lookup is left out. */
  private async nameOwners(sum: DamageAggregate, current: () => boolean) {
    for (const n of sum.needs) {
      const row = this.rows().find((r) => r.id === n.assessment_id);
      if (!row || this.owners()[n.owner_person_id]) continue;
      try {
        const o = await this.api.owner(n.owner_person_id, row.office_id, row.barangay_id);
        if (!current()) return;
        this.owners.update((all) => ({ ...all, [o.person_id]: o.name }));
      } catch {
        /* shown without a name */
      }
    }
  }

  /** "Housing 2, Livelihood 1": counted barangays that gave no amount, by kind (in the "i"). */
  protected readonly noAmount = computed(() =>
    (this.aggregate()?.category_estimates ?? [])
      .filter((c) => c.unknown_record_count)
      .map((c) => DAMAGE_LABELS[c.kind] + ' ' + c.unknown_record_count)
      .join(', '),
  );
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
