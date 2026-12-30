import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiError } from '../../core/api-client';
import { barangayName } from '../../core/barangays';
import { fmtDate } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { preparednessError } from '../../core/preparedness-api';
import { CHECKS, GROUP_WORDS, RiskGroup, RiskProfileApi, RiskRow, small } from '../../core/risk-profile-api';
import { Icon } from '../../core/ui';
import { textHas } from '../../core/text-match';
import { KpiCard } from '../kpi-card';
import { ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { FilterPanel } from '../filter-panel';
import { BOARD_STYLES } from './board-kit';
import { TABLE_STYLES, TableFoot, TableSearch } from './table-tools';

export const RISK_BASE = '/sakuna/barangay-preparedness';
const RISK_ORDER = ['high', 'moderate', 'low', 'unassessed'];
export const RISK_TONE: Record<string, string> = { high: 'tone-rose', moderate: 'tone-gold', low: 'tone-green', unassessed: 'tone-slate' };
export const GROUP_TONE: Record<RiskGroup, string> = {
  validated: 'tone-green',
  pending: 'tone-gold',
  stale: 'tone-slate',
  unassessed: 'tone-slate',
};
const DAY_MS = 86_400_000;

/**
 * Sakuna › Barangay preparedness › Risk profiles (owner's pick A1, 11 Dec 2026). One row per barangay from
 * `GET /staff/barangay-risk-profiles`: the recorded category and assessment state, readiness (Complete planning checks of
 * five, counted only for a validated assessment within its review date), exposed households, seniors and PWD from the
 * registry, and incidents in the last 12 months. No calculated hazard score. A row opens the barangay's risk profile.
 */
@Component({
  selector: 'app-risk-profiles-board',
  imports: [PageFrame, RouterLink, Icon, ListState, KpiCard, FilterPanel, TableSearch, TableFoot],
  template: `
    <app-page-frame [tab]="tab" active="barangay-preparedness" title="Barangay preparedness" [board]="true" [live]="true" icon="check" [desc]="desc">
      <!-- 30 Dec 2026: a list that couldn't be read showed "0 of 0 validated", "0 high risk" and "No planning check is open." Now only
           what was read is counted: "…" while it loads, and the reason alone when it failed. -->
      @if (read()) { <div bannerAside class="season" aria-label="Season progress">
        <div class="shead"><span>Season progress</span><span><b>{{ count('validated') }}</b> of {{ rows().length }} validated</span></div>
        <div class="meter" aria-hidden="true">
          <span class="v" [style.width.%]="pct('validated')"></span><span class="p" [style.width.%]="pct('pending')"></span><span class="d" [style.width.%]="pct('stale')"></span>
        </div>
        <!-- FI-54 (24 Dec 2026): each count opens the list on its group, kept in the address. -->
        <div class="slegend"><a [routerLink]="[base, 'risk']" [queryParams]="{ group: 'pending' }">{{ count('pending') }} not official yet</a><a [routerLink]="[base, 'risk']" [queryParams]="{ group: 'stale' }">{{ count('stale') }} review expired</a><a [routerLink]="[base, 'risk']" [queryParams]="{ group: 'unassessed' }">{{ count('unassessed') }} not assessed</a></div>
      </div> }
    </app-page-frame>
    @if (canView()) {
      @if (!error()) {
      <section class="cards" aria-label="Key figures" [attr.aria-busy]="busy()">
        <app-kpi-card class="rise d1" label="High risk · validated" icon="alert" tone="tone-rose" [value]="fig(highValidated())" note="Validated and still current" [chart]="false" [side]="read()">
          <span kpiSide class="kb" role="img" [attr.aria-label]="mixWords(riskMix())"><span class="kseg">@for (m of riskMix(); track m.label) { <i [class]="m.tone" [style.flex-grow]="m.n"></i> }</span>@for (m of riskMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
        <app-kpi-card class="rise d1" label="Open checks" icon="check" tone="tone-gold" [value]="fig(openChecks())" [note]="acrossWords()" [chart]="false" [side]="read()">
          <span kpiSide class="kb" role="img" [attr.aria-label]="mixWords(checkMix())"><span class="kseg">@for (m of checkMix(); track m.label) { <i [class]="m.tone" [style.flex-grow]="m.n"></i> }</span>@for (m of checkMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
        <app-kpi-card class="rise d1" label="Exposed households" icon="home" tone="tone-brand-soft" [value]="fig(exposed().total)" [note]="read() ? 'In ' + exposed().n + ' of ' + rows().length + ' assessments' : ''" [chart]="false" [side]="read()">
          <span kpiSide class="kb" role="img" [attr.aria-label]="'Most exposed: ' + mixWords(topExposed())">@for (m of topExposed(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> } @empty { <span class="kl">None recorded yet</span> }</span>
        </app-kpi-card>
        <app-kpi-card class="rise d1" label="Not validated" icon="clock" tone="tone-slate" [value]="fig(rows().length - count('validated'))" [note]="read() ? 'Of ' + rows().length + ' barangays' : ''" [chart]="false" [side]="read()">
          <span kpiSide class="kb" role="img" [attr.aria-label]="mixWords(stateMix())"><span class="kseg">@for (m of stateMix(); track m.label) { <i [class]="m.tone" [style.flex-grow]="m.n"></i> }</span>@for (m of stateMix(); track m.label) { <span class="kr"><i [class]="'d ' + m.tone"></i><span class="kl">{{ m.label }}</span><b>{{ m.n }}</b></span> }</span>
        </app-kpi-card>
      </section>
      }
      <div class="rgrid" [class.few]="!read() || shown().length < 6">
        <section class="bcard tcard rise d2 span2" aria-labelledby="rp-h" [attr.aria-busy]="busy()">
          <div class="bhead"><h2 id="rp-h">Barangays</h2>@if (read()) {<span class="tcount">{{ rows().length }}</span><span class="bnote">As of {{ asOf() }}</span>}</div>
          @if (!error()) { <div class="ttools">
            <app-table-search label="Search barangays" placeholder="Search barangay or hazard" [(value)]="find" />
            <app-filter-panel align="right" [active]="filtersOn()" [results]="shown().length" [noun]="['barangay', 'barangays']" (clear)="clearFilters()">
              <label class="fl"><span>Recorded risk</span>
                <select aria-label="Filter by recorded risk" (change)="risk.set($any($event.target).value)">
                  <option value="all" [selected]="risk() === 'all'">All ({{ rows().length }})</option>
                  @for (r of riskOrder; track r) { <option [value]="r" [selected]="risk() === r">{{ w(r) }} ({{ byRisk(r) }})</option> }
                </select></label>
              <label class="fl"><span>Assessment</span>
                <select aria-label="Filter by assessment" (change)="group.set($any($event.target).value)">
                  <option value="all" [selected]="group() === 'all'">All</option>
                  @for (g of groups; track g) { <option [value]="g" [selected]="group() === g">{{ groupWords[g] }} ({{ count(g) }})</option> }
                </select></label>
              <label class="fl"><span>Planning checks</span>
                <select aria-label="Filter by planning checks" (change)="checks.set($any($event.target).value)">
                  <option value="all" [selected]="checks() === 'all'">All</option>
                  <option value="open" [selected]="checks() === 'open'">Not all complete</option>
                  <option value="complete" [selected]="checks() === 'complete'">All five complete</option>
                </select></label>
            </app-filter-panel>
            <label class="vfield tsort"><span>Sort</span>
              <select aria-label="Sort" (change)="sort.set($any($event.target).value)">
                <option value="attention" [selected]="sort() === 'attention'">Needs attention</option>
                <option value="name" [selected]="sort() === 'name'">A to Z</option>
              </select></label>
          </div> }
          <app-list-state [loading]="busy()" [error]="error()" [count]="shown().length" what="barangays" [empty]="rows().length ? 'No barangays match these filters.' : 'No barangays in your access.'" (retry)="load()" />
          @if (shown().length) {
            <!-- FI-57 (24 Dec 2026): below 60rem each barangay is a short card, not a 760 px table to scroll sideways. -->
            <div class="scroll-x"><table class="blist tlist minw as-cards wide"><caption class="sr-only">Barangays</caption>
              <thead><tr><th>Barangay</th><th>Recorded risk</th><th>Assessment</th><th>Planning checks</th><th>Exposed households</th><th>Seniors · PWD</th><th>Incidents (12 mo)</th><th class="tgo"><span class="sr-only">Open</span></th></tr></thead>
              <tbody>@for (r of pageRows(); track r.barangay_id) {
                <tr class="go" (click)="open(r)">
                  <td data-label="Barangay"><a class="rowpick tname" [routerLink]="[base, 'risk', r.barangay_id]" (click)="$event.stopPropagation()"><span class="tav" aria-hidden="true">{{ r.barangay.charAt(0) }}</span>
                    <span><span class="t">{{ r.barangay }}</span><span class="s">{{ r.hazard || 'Hazard not recorded' }}</span></span></a></td>
                  <td data-label="Recorded risk"><span [class]="'tdot ' + r.risk">{{ r.risk === 'unassessed' ? 'Not assessed' : w(r.risk) }}</span></td>
                  <td data-label="Assessment" class="nowrap"><span [class]="'tag dot ' + groupTone[r.group]">{{ groupWords[r.group] }}</span></td>
                  <td data-label="Planning checks" class="nowrap">
                    @if (r.group === 'unassessed') { <span class="bnote">No assessment</span> }
                    @else {
                      <span class="tpips" [class.faded]="!r.readiness.counted" [attr.aria-label]="squaresLabel(r)" role="img">@for (c of ordered(r); track c.domain) { <i [class]="c.status"></i> }</span>
                      @if (r.readiness.counted) { <span class="tfrac">{{ r.readiness.complete }}<small>/5</small></span> }
                      @else { <span class="bnote">{{ r.group === 'stale' ? 'Not counted' : 'Not official' }}</span> }
                    }
                  </td>
                  <td data-label="Exposed households">@if (r.exposed_households !== null) { <b class="num">{{ r.exposed_households.toLocaleString('en-PH') }}</b> } @else { <span class="bnote">Not recorded</span> }</td>
                  <td data-label="Seniors · PWD" class="nowrap">@if (r.people; as p) { {{ few(p.seniors) }} · {{ few(p.pwd) }} } @else { <span class="bnote">Not in your access</span> }</td>
                  <td data-label="Incidents (12 mo)">@if (r.incidents_12mo !== null) { {{ r.incidents_12mo }} } @else { <span class="bnote">Not in your access</span> }</td>
                  <td class="tgo"><span aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></td>
                </tr>
              }</tbody>
            </table></div>
            <app-table-foot [total]="shown().length" [size]="10" label="Pages of barangays" [(page)]="page" />
          }
        </section>
        <!-- Live run H1.6 (25 Dec 2026): two cards side by side under the table, not one long card down the page. -->
        @if (read()) { <div class="rside">
        <section class="bcard rise d3" aria-labelledby="rc-h">
          <h2 id="rc-h">Planning checks by area</h2>
          <p class="bnote">Counted from the {{ count('validated') }} validated, current assessments.</p>
          <ul class="bars">@for (c of byCheck(); track c.domain) {
            <li><div class="bl"><span>{{ c.label }}</span><span class="bnote">{{ c.complete }} of {{ c.n }} complete</span></div>
              <div class="seg" aria-hidden="true"><span class="c" [style.flex-grow]="c.complete"></span><span class="o" [style.flex-grow]="c.open"></span><span class="u" [style.flex-grow]="c.unknown"></span></div></li>
          }</ul>
          <div class="legend"><span><i class="c"></i>Complete</span><span><i class="o"></i>Open</span><span><i class="u"></i>Not reviewed</span></div>
          <!-- Test matrix B7.2: offered only while a check is open; with none, the line says so. -->
          @if (openChecks()) { <button type="button" class="btn small self" (click)="showOpen()">Show barangays with open checks</button> } @else { <p class="bnote">No planning check is open.</p> }
        </section>
        <section class="bcard rise d3" aria-labelledby="rr-h">
          <h2 id="rr-h">Barangays by readiness</h2>
          <!-- 31 Dec 2026: four bars, as on the card beside it; as four grey boxes each stood more than half empty. -->
          <ul class="bars even">@for (m of words(); track m.label) {
            <li><div class="bl"><span>{{ m.label }}</span><span class="bnote">{{ m.n }} of {{ rows().length }}</span></div>
              <div class="seg" aria-hidden="true"><span [style.width.%]="(m.n / (rows().length || 1)) * 100" [style.background]="m.tone"></span></div></li>
          }</ul>
          <h3 class="bsub sep">Reviews ending in 30 days</h3>
          @if (ending().length) {
            <ul class="ending">@for (r of ending(); track r.barangay_id) {
              <li><span>{{ r.barangay }} <span class="bnote">· {{ day(r.expires_on!) }}</span></span>
                <a class="tag tone-gold" [routerLink]="[base, canEdit() ? 'edit' : 'profile', r.barangay_id]">{{ canEdit() ? 'Renew' : 'Open' }}</a></li>
            }</ul>
          } @else { <p class="bnote">None in the next 30 days.</p> }
        </section>
        </div> }
      </div>
    } @else {
      <p class="bempty">Needs Barangay preparedness access.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    .season { flex: 0 1 300px; min-width: 0; padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); background: var(--on-brand-soft); border: 1px solid var(--on-brand-line); display: flex; flex-direction: column; gap: var(--s-2); position: relative; }
    .shead { display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); font-size: var(--fs-sm); color: var(--brand-100); }
    .shead b { font-size: var(--fs-xl); font-weight: 600; color: var(--white); }
    .meter { display: flex; height: 8px; border-radius: var(--r-pill); background: var(--on-brand-line); overflow: hidden; }
    .meter .v { background: var(--white); } .meter .p { background: var(--gold); } .meter .d { background: var(--gold-300); }
    .slegend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); color: var(--brand-100); }
    .slegend a { color: inherit; text-decoration: underline; text-underline-offset: var(--s-0); }
    /* Four across where each has room for its breakdown beside the figure; else two and two, never three and one. */
    .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-4); }
    @media (max-width: 1320px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 540px) { .cards { grid-template-columns: minmax(0, 1fr); } }
    .rgrid { display: grid; grid-template-columns: minmax(0, 2.4fr) minmax(18rem, 1fr); gap: var(--s-4); }
    /* Beside the table the two cards stand one above the other and end where it does; under it they share a row.
       The readiness figures take the height that is left, so neither card has an empty foot. */
    .rside { display: grid; gap: var(--s-4); grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 1fr; }
    .rside > * { min-width: 0; }
    .rgrid.few { grid-template-columns: minmax(0, 1fr); }
    .rgrid.few .rside { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto; }
    /* Test matrix F7.1 (24 Dec 2026): at 800 px the page was 902 px wide; a grid item's content may not widen its column. */
    .rgrid > *, .cards > * { min-width: 0; }
    .tlist.minw { min-width: 760px; }
    .span2 { grid-column: auto; }
    /* Sakuna review (23 Dec 2026): on a laptop the table needs the full width, or its last columns are cut; the chart
       goes under it. 31 Dec 2026: at 1536 four columns still stood out of sight, so they share a row only on a wide screen. */
    @media (max-width: 1880px) {
      .rgrid { grid-template-columns: minmax(0, 1fr); } .span2 { grid-column: auto; }
      .rside { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto; }
    }
    @media (max-width: 640px) { .rside, .rgrid.few .rside { grid-template-columns: minmax(0, 1fr); } }
    .num { font-weight: 500; color: var(--ink); }
    .cards { --kpi-h: 124px; }
    .kb { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-2xs); color: var(--muted); }
    .kr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--s-1); }
    .kl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .kr i.d { width: 6px; height: 6px; border-radius: 50%; }
    .kseg { display: flex; gap: var(--s-0); height: 6px; border-radius: var(--r-pill); overflow: hidden; background: var(--slate-50); margin-bottom: var(--s-0); }
    .kb .r { background: var(--rose); } .kb .g { background: var(--gold); } .kb .gr { background: var(--green); } .kb .s { background: var(--muted); } .kb .b { background: var(--brand); }
    .kr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
    /* The hazard under a barangay's name may wrap: a long one pushed the last columns out of sight (31 Dec 2026). */
    .nowrap { white-space: nowrap; }
    /* Beside the menu on a small laptop the columns wrap, so the last ones are not cut off (25 Dec 2026). */
    @media (max-width: 1400px) { .tlist .nowrap, .tlist .s { white-space: normal; } .tlist th, .tlist td { padding-inline: var(--s-1); } .tlist.minw { min-width: 0; } }
    @media (min-width: 1001px) and (max-width: 1100px) { .tlist .tav { display: none; } .tlist .tgo { width: var(--s-5); } .tlist tr > :first-child { padding-left: var(--s-3); } .tlist tr > :last-child { padding-right: var(--s-2); } }
    .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    /* The bars share the height that the card beside it gives. */
    .bars.even { flex: 1 1 auto; justify-content: space-around; }
    .bsub.sep { padding-top: var(--s-3); border-top: 1px solid var(--line); }
    .bl { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); margin-bottom: var(--s-1); }
    .seg { display: flex; height: 8px; border-radius: var(--r-pill); overflow: hidden; background: var(--slate-50); }
    .seg .c, .legend .c { background: var(--green); } .seg .o, .legend .o { background: var(--gold); } .seg .u, .legend .u { background: var(--line); }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s-3); font-size: var(--fs-xs); color: var(--muted); }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: var(--r-sm); margin-right: var(--s-1); vertical-align: middle; }
    .ending { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); }
    .ending li { display: flex; justify-content: space-between; align-items: center; gap: var(--s-2); }
    .ending a.tag { text-decoration: none; }
    .self { align-self: flex-start; }
  `,
})
export class RiskProfilesBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(RiskProfileApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = RISK_BASE;
  protected readonly w = plainKey;
  protected readonly day = fmtDate;
  protected readonly few = small;
  protected readonly riskOrder = RISK_ORDER;
  protected readonly groups: RiskGroup[] = ['validated', 'pending', 'stale', 'unassessed'];
  protected readonly groupWords = GROUP_WORDS;
  protected readonly groupTone = GROUP_TONE;
  protected readonly desc = 'Recorded risk, assessment and planning checks per barangay.';
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'barangay-preparedness') &&
      can(this.access.current(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  protected readonly canEdit = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));

  private readonly all = signal<RiskRow[]>([]);
  protected readonly asOfDay = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** The list is here. Until then every count on this page would be a 0 that means nothing. */
  protected readonly read = signal(false);
  protected fig(n: number) {
    return this.read() ? n.toLocaleString('en-PH') : '…';
  }
  protected readonly risk = signal('all');
  protected readonly group = signal('all');
  /** Planning checks (owner, 13 Dec 2026: the Planning list became this filter): all, not all complete, or all five complete. */
  protected readonly checks = signal('all');
  protected readonly sort = signal<'attention' | 'name'>('attention');
  protected readonly page = signal(0);
  private epoch = 0;

  protected readonly asOf = computed(() => (this.asOfDay() ? fmtDate(this.asOfDay()) : '–'));
  /** The barangays in the person's current scope (the top bar's barangay picker). */
  protected readonly rows = computed(() => {
    const f = this.access.scopeFilter();
    return f === 'ALL' ? this.all() : this.all().filter((r) => r.barangay === f);
  });
  /** Edge matrix Q7 (25 Dec 2026): which barangays the figure is for, so it doesn't claim all of them when one is chosen above. */
  protected readonly acrossWords = computed(() => {
    const f = this.access.scopeFilter();
    if (f !== 'ALL') return 'In ' + barangayName(f);
    return Array.isArray(this.access.current().scope) ? 'Across your barangays' : 'Across all barangays';
  });
  /** The search box: part of a barangay's name or its hazard (owner, 12 Dec 2026). */
  protected readonly find = signal('');
  protected readonly shown = computed(() => {
    const k = this.risk(),
      g = this.group(),
      c = this.checks();
    const list = this.rows().filter(
      (r) =>
        (k === 'all' || r.risk === k) &&
        (g === 'all' || r.group === g) &&
        (c === 'all' || (r.group !== 'unassessed' && (c === 'complete') === (r.readiness.complete === 5))) &&
        [r.barangay, r.hazard].some((v) => textHas(v, this.find())),
    );
    return [...list].sort(this.sort() === 'name' ? (a, b) => a.barangay.localeCompare(b.barangay) : attention);
  });
  protected readonly pageRows = computed(() => this.shown().slice(this.page() * 10, this.page() * 10 + 10));
  /** Filters that are not at their default, for the Filters button's badge. */
  protected readonly filtersOn = computed(
    () => (this.risk() !== 'all' ? 1 : 0) + (this.group() !== 'all' ? 1 : 0) + (this.checks() !== 'all' ? 1 : 0),
  );
  protected clearFilters() {
    this.risk.set('all');
    this.group.set('all');
    this.checks.set('all');
  }
  /** The side card's button: the barangays with an assessment whose five checks are not all complete. */
  protected showOpen() {
    this.clearFilters();
    this.checks.set('open');
  }
  protected readonly highValidated = computed(() => this.rows().filter((r) => r.risk === 'high' && r.group === 'validated').length);
  protected readonly openChecks = computed(() => this.rows().reduce((s, r) => s + (r.group === 'unassessed' ? 0 : r.readiness.open), 0));
  protected readonly exposed = computed(() => {
    const known = this.rows().filter((r) => r.exposed_households !== null);
    return { total: known.reduce((s, r) => s + (r.exposed_households ?? 0), 0), n: known.length };
  });
  protected readonly byCheck = computed(() => {
    const counted = this.rows().filter((r) => r.readiness.counted);
    return CHECKS.map((c) => {
      const st = counted.map((r) => r.checks.find((x) => x.domain === c.domain)?.status ?? 'unknown');
      return {
        ...c,
        n: counted.length,
        complete: st.filter((s) => s === 'complete').length,
        open: st.filter((s) => s === 'open').length,
        unknown: st.filter((s) => s === 'unknown').length,
      };
    });
  });
  /** The breakdowns beside the key figures (owner, 11 Dec 2026: no dead space). */
  protected readonly riskMix = computed(() =>
    mix([
      { label: 'High', n: this.byRisk('high'), tone: 'r' },
      { label: 'Moderate', n: this.byRisk('moderate'), tone: 'g' },
      { label: 'Low', n: this.byRisk('low'), tone: 'gr' },
      { label: 'Not assessed', n: this.byRisk('unassessed'), tone: 's' },
    ]),
  );
  protected readonly checkMix = computed(() => {
    const on = this.rows().filter((r) => r.group !== 'unassessed');
    const sum = (k: 'complete' | 'open' | 'unknown') => on.reduce((s, r) => s + r.readiness[k], 0);
    return mix([
      { label: 'Complete', n: sum('complete'), tone: 'gr' },
      { label: 'Open', n: sum('open'), tone: 'g' },
      { label: 'Not reviewed', n: sum('unknown'), tone: 's' },
    ]);
  });
  protected readonly topExposed = computed(() =>
    mix(
      this.rows()
        .filter((r) => r.exposed_households !== null)
        .sort((a, b) => b.exposed_households! - a.exposed_households! || a.barangay.localeCompare(b.barangay))
        .slice(0, 3)
        .map((r) => ({ label: r.barangay, n: r.exposed_households!, tone: 'b' })),
    ),
  );
  protected readonly stateMix = computed(() =>
    mix([
      { label: 'Not official yet', n: this.count('pending'), tone: 'g' },
      { label: 'Review expired', n: this.count('stale'), tone: 's' },
      { label: 'Not assessed', n: this.count('unassessed'), tone: 'r' },
    ]),
  );
  /** Counted barangays by their readiness word, and those not counted. */
  protected readonly words = computed(() => {
    const counted = this.rows().filter((r) => r.readiness.counted);
    const n = (lo: number, hi: number) => counted.filter((r) => r.readiness.complete >= lo && r.readiness.complete <= hi).length;
    return [
      { label: 'Ready', n: n(5, 5), tone: 'var(--green)' },
      { label: 'Partly ready', n: n(3, 4), tone: 'var(--gold)' },
      { label: 'Needs support', n: n(0, 2), tone: 'var(--rose)' },
      { label: 'Not counted', n: this.rows().length - counted.length, tone: 'var(--muted)' },
    ];
  });
  /** Validated reviews whose date falls within the next 30 days, soonest first. */
  protected readonly ending = computed(() => {
    const today = this.asOfDay();
    if (!today) return [];
    const limit = new Date(Date.parse(today + 'T00:00:00Z') + 30 * DAY_MS).toISOString().slice(0, 10);
    return this.rows()
      .filter((r) => r.group === 'validated' && r.expires_on && r.expires_on <= limit)
      .sort((a, b) => a.expires_on!.localeCompare(b.expires_on!))
      .slice(0, 5);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // FI-54 (24 Dec 2026): the filters live in the address (`?group=pending`, `?risk=`, `?checks=`), so a count in the
    // banner opens its group, and a reload or a shared link keeps the same list. Edge matrix O12 (25 Dec 2026): so do the
    // sort, the search and the page.
    const q = this.route.snapshot?.queryParamMap;
    if (q) this.readAddress(q);
    keepInAddress(
      () => ({
        risk: this.risk() === 'all' ? null : this.risk(),
        group: this.group() === 'all' ? null : this.group(),
        checks: this.checks() === 'all' ? null : this.checks(),
        sort: this.sort() === 'name' ? 'name' : null,
        q: this.find().trim() || null,
        page: this.page() ? String(this.page() + 1) : null,
      }),
      (p) => this.readAddress(p),
    );
    // Another choice starts at its first page; the page in the address is kept as the board opens.
    let before = '';
    effect(() => {
      const now = JSON.stringify([this.risk(), this.group(), this.checks(), this.sort(), this.find(), this.access.scopeFilter()]);
      untracked(() => {
        if (before && now !== before) this.page.set(0);
        before = now;
      });
    });
  }
  private readAddress(q: ParamMap) {
    const pick = (k: string, ok: readonly string[]) => {
        const v = q.get(k) ?? '';
        return ok.includes(v) ? v : 'all';
      },
      page = Number(q.get('page'));
    this.risk.set(pick('risk', RISK_ORDER));
    this.group.set(pick('group', this.groups));
    this.checks.set(pick('checks', ['open', 'complete']));
    this.sort.set(q.get('sort') === 'name' ? 'name' : 'attention');
    this.find.set(q.get('q') ?? '');
    this.page.set(Number.isInteger(page) && page > 1 ? page - 1 : 0);
  }

  async load() {
    const epoch = ++this.epoch;
    this.all.set([]);
    this.read.set(false);
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    try {
      const r = await this.api.list();
      if (epoch !== this.epoch) return;
      this.all.set(r.items);
      this.read.set(true);
      // A page past the end (fewer barangays since the link was made) opens the last one.
      this.page.update((p) => Math.min(p, Math.max(0, Math.ceil(this.shown().length / 10) - 1)));
      this.asOfDay.set(r.as_of);
    } catch (e) {
      if (epoch === this.epoch)
        this.error.set(e instanceof ApiError || e instanceof Error ? preparednessError(e) : 'Could not load the risk profiles.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected count(g: string) {
    return this.rows().filter((r) => r.group === g).length;
  }
  protected byRisk(k: string) {
    return this.rows().filter((r) => r.risk === k).length;
  }
  protected pct(g: string) {
    const n = this.rows().length;
    return n ? (this.count(g) / n) * 100 : 0;
  }
  protected riskTone(r: string) {
    return RISK_TONE[r] ?? 'tone-slate';
  }
  protected ordered(r: RiskRow) {
    return orderedChecks(r);
  }
  protected squaresLabel(r: RiskRow) {
    return squaresLabel(r);
  }
  protected mixWords(m: { label: string; n: number }[]) {
    return m.map((x) => `${x.label} ${x.n}`).join(', ');
  }
  protected open(r: RiskRow) {
    void this.router.navigate([RISK_BASE, 'risk', r.barangay_id]);
  }
}

/** Each part's share of the largest, for the bars beside a key figure. */
function mix(list: { label: string; n: number; tone: string }[]) {
  const max = Math.max(1, ...list.map((x) => x.n));
  return list.map((x) => ({ ...x, pct: (x.n / max) * 100 }));
}
/** The five checks in the fixed order, whatever order the server lists them in. */
export function orderedChecks(r: RiskRow) {
  return CHECKS.map((c) => r.checks.find((x) => x.domain === c.domain) ?? { domain: c.domain, owner: '', status: 'unknown' as const });
}
export function squaresLabel(r: RiskRow) {
  const words = `${r.readiness.complete} complete, ${r.readiness.open} open, ${r.readiness.unknown} not reviewed`;
  return r.readiness.counted ? `Readiness: ${words}` : `Not counted (${GROUP_WORDS[r.group].toLowerCase()}): ${words}`;
}
/** "Needs attention": high recorded risk first, then the lowest counted readiness, then the most exposed households. */
function attention(a: RiskRow, b: RiskRow) {
  const ready = (r: RiskRow) => (r.readiness.counted ? r.readiness.complete : -1);
  return (
    RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) ||
    ready(a) - ready(b) ||
    (b.exposed_households ?? -1) - (a.exposed_households ?? -1) ||
    a.barangay.localeCompare(b.barangay)
  );
}
