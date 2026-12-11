import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { fmtDate, monthYear } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { preparednessError } from '../../core/preparedness-api';
import { CHECKS, GROUP_WORDS, RiskGroup, RiskProfiles, RiskProfileApi, RiskRow, readinessWord, small } from '../../core/risk-profile-api';
import { Icon } from '../../core/ui';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES } from './board-kit';
import { GROUP_TONE, RISK_BASE, RISK_TONE, orderedChecks } from './risk-profiles-board';
import { PREPAREDNESS_CHECK_TONE, TONE_FILL } from '../../core/status';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One barangay's risk profile (owner's pick A2, 11 Dec 2026): readiness, vulnerable sectors, the recorded risk, reported
 * resources and incidents by month, from `GET /staff/barangay-risk-profiles?barangay_id=`. A part the person may not see
 * says so and has no link. Editing stays on the assessment's own profile and edit views.
 */
@Component({
  selector: 'app-risk-profile-page',
  imports: [PageFrame, RouterLink, Icon],
  template: `
    <div class="topbar">
      <a class="bk" [routerLink]="[base, 'risk']"><app-icon name="back" [size]="14" />Risk profiles</a>
      @if (row(); as r) {
        <span class="acts">
          <a class="btn small" [routerLink]="[base, 'profile', r.barangay_id]"><app-icon name="doc" [size]="16" />Open assessment</a>
          @if (canAdvise()) { <a class="btn small" routerLink="/sakuna/advisories-and-alerts/compose"><app-icon name="bell" [size]="16" />Draft advisory</a> }
          <button type="button" class="btn small" (click)="print()">Export PDF</button>
        </span>
      }
    </div>
    <app-page-frame [tab]="tab" active="barangay-preparedness" [title]="row() ? 'Barangay ' + row()!.barangay : 'Barangay risk profile'" [board]="true" [live]="true" [pillAfter]="true" icon="pin" [desc]="subtitle()" [figures]="figures()">
      @if (row(); as r) {
        <span inBanner class="ib">
          <span [class]="'pill plain ' + riskTone(r.risk)">{{ r.risk === 'unassessed' ? 'Risk not assessed' : w(r.risk) + ' risk · recorded' }}</span>
          <span class="pill plain on-brand">{{ groupLine(r) }}</span>
        </span>
      }
    </app-page-frame>
    @if (!canView()) {
      <p class="bempty">This page needs Barangay preparedness access. Ask an administrator for it.</p>
    } @else if (busy()) {
      <p class="bempty" aria-busy="true">Loading the risk profile…</p>
    } @else if (error()) {
      <p class="bempty" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
    } @else if (row(); as r) {
      <div class="rgrid">
        <!-- 3 · Preparedness readiness -->
        <section class="bcard rise d1" aria-labelledby="rd-h">
          <div class="bhead"><h2 id="rd-h">Preparedness readiness</h2><span [class]="'tag dot ' + groupTone[r.group]">{{ r.group === 'validated' ? 'Validated · current' : groupWord(r.group) }}</span></div>
          @if (r.group === 'unassessed') {
            <p class="bempty">No assessment yet, so readiness is not counted.</p>
          } @else {
            <div class="ring">
              <span class="dial">
                <svg viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="15.9" /><circle class="val" [class.faded]="!r.readiness.counted" cx="18" cy="18" r="15.9" [attr.stroke-dasharray]="(r.readiness.complete / 5) * 100 + ' 100'" /></svg>
                <span class="in">@if (r.readiness.counted) { <b>{{ r.readiness.complete }}</b> of 5 <small>complete</small> } @else { <small>Not counted</small> }</span>
              </span>
              <div class="rtext">
                @if (r.readiness.counted) {
                  <h3>{{ word(r) }}</h3>
                  <p>{{ r.readiness.complete }} planning checks complete, {{ r.readiness.open }} open, {{ r.readiness.unknown }} not reviewed. Counted only from this validated assessment.</p>
                } @else {
                  <h3 class="muted">{{ r.group === 'stale' ? 'Review expired' : 'Not official yet' }}</h3>
                  <p>{{ r.group === 'stale' ? 'Last review ended ' + (r.expires_on ? day(r.expires_on) : 'on a date not recorded') + '; not counted until renewed.' : 'Counts once the assessment is validated.' }}</p>
                }
              </div>
            </div>
          }
          <ul class="checks">@for (c of checks(); track c.domain) {
            <li><span [class]="'st ' + c.status" aria-hidden="true">@if (c.status === 'complete') { <app-icon name="tick" [size]="12" /> }</span>
              <span class="cn">{{ c.label }}</span><span class="of">{{ c.office }}</span>
              <span [class]="'tag ' + checkTone(c.status)">{{ c.status === 'unknown' ? 'Not reviewed' : w(c.status) }}</span></li>
          }</ul>
          <a class="lnk" [routerLink]="[base, 'planning']">Open Planning checks</a>
        </section>

        <!-- 4 · Vulnerable sectors -->
        <section class="bcard rise d2 span2" aria-labelledby="vs-h">
          <div class="bhead"><h2 id="vs-h">Vulnerable sectors</h2>@if (r.people; as p) { <span class="bnote">Of {{ p.people.toLocaleString('en-PH') }} registered residents · a person can be in more than one</span> }</div>
          @if (r.people; as p) {
            <ul class="sec">
              @for (s of sectors(); track s.label) {
                <li><span class="sl">{{ s.label }}</span><span class="sv">{{ few(s.n) }}@if (s.share) { <span class="bnote"> · {{ s.share }}</span> }</span>
                  <span class="sb" aria-hidden="true"><span [style.width.%]="s.pct" [style.background]="s.color"></span></span></li>
              }
              <li class="na"><span class="sl">Pregnant and lactating</span><span class="bnote">Not in the registry</span>
                <span class="bnote full">Recorded only on evacuee lists during a disaster, so the registry cannot count them.</span></li>
            </ul>
            <div class="tiles">
              <div><b>{{ few(p.households_with.senior) }}</b><span>Households with a senior</span></div>
              <div><b>{{ few(p.households_with.pwd) }}</b><span>With a PWD</span></div>
              <div><b>{{ few(p.households_with.four_ps) }}</b><span>4Ps households</span></div>
              <div><b>{{ few(p.households_with.solo_parent) }}</b><span>Solo-parent households</span></div>
            </div>
            @if (canVulnerability()) { <a class="lnk" routerLink="/residents/household-vulnerability">Open Residents › Household vulnerability</a> }
          } @else {
            <p class="bempty grow">Not in your access. Registry counts need Residents › Resident registry for this barangay.</p>
          }
        </section>

        <!-- 5 · Risk profile -->
        <section class="bcard rise d3" aria-labelledby="rk-h">
          <div class="bhead"><h2 id="rk-h">Risk profile</h2><span [class]="'tag ' + riskTone(r.risk)">{{ r.risk === 'unassessed' ? 'Not assessed' : w(r.risk) + ' · recorded' }}</span></div>
          <dl class="rows">
            <div><dt>Hazards</dt><dd class="wrap tags">@for (h of hazards(); track h) { <span class="tag tone-slate">{{ h }}</span> } @empty { Not recorded }</dd></div>
            <div><dt>Assessed</dt><dd>{{ r.assessed_on ? day(r.assessed_on) : 'Not recorded' }}@if (r.expires_on) { · review by {{ day(r.expires_on) }} }</dd></div>
            <div><dt>Gaps</dt><dd>{{ r.gaps || 'None recorded' }}</dd></div>
          </dl>
          @if (detail()?.incidents; as inc) {
            <div class="map" role="img" [attr.aria-label]="inc.located + ' incident locations'">
              <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
                @for (x of gridX; track x) { <line [attr.x1]="x" y1="0" [attr.x2]="x" y2="60" /> }
                @for (y of gridY; track y) { <line x1="0" [attr.y1]="y" x2="100" [attr.y2]="y" /> }
              </svg>
              @for (p of pins(); track $index) { <span [class]="'pinm ' + (p.flood ? 'fl' : 'ot')" [style.left.%]="p.x" [style.top.%]="p.y"></span> }
            </div>
            <p class="legend"><span class="k fl"></span>Flooding <span class="k ot"></span>Other</p>
            <p class="bnote">{{ inc.located }} of {{ inc.total }} incidents have a map location</p>
          } @else {
            <p class="bempty grow">Incident locations are not in your access.</p>
          }
          @if (canIncidents()) { <a class="lnk" routerLink="/sakuna/incident-reports">Open Incident reports</a> }
        </section>

        <!-- 6 · Resources -->
        <section class="bcard rise d3" aria-labelledby="rs-h">
          <div class="bhead"><h2 id="rs-h">Resources</h2><span class="bnote">From center profiles and Command</span></div>
          <div class="tiles two">
            <div><b>{{ r.capacity ?? '–' }}</b><span>Reported capacity</span></div>
            <div><b>{{ r.exposed_households ?? '–' }}</b><span>Exposed households</span></div>
          </div>
          <ul class="res">
            @if (detail()?.centres; as cs) {
              @for (c of cs; track c.id) {
                <li><span class="ri"><app-icon name="building" [size]="16" /></span>
                  <span class="rt">@if (canCentres()) { <a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a> } @else { {{ c.name }} }
                    <small>Reported capacity {{ c.capacity ?? 'not recorded' }}{{ c.services.length ? ' · ' + c.services.join(', ') : '' }}</small></span>
                  <span [class]="'tag ' + centreTone(c.status)">{{ w(c.status) }}</span></li>
              } @empty {
                <li><span class="ri"><app-icon name="building" [size]="16" /></span><span class="rt">Evacuation center<small>None recorded in this barangay</small></span><span class="tag tone-slate">Unknown</span></li>
              }
            } @else {
              <li><span class="ri"><app-icon name="building" [size]="16" /></span><span class="rt">Evacuation centers<small>Not in your access</small></span></li>
            }
            @if (detail()?.teams; as ts) {
              @for (t of ts; track t.name) {
                <li><span class="ri"><app-icon name="users" [size]="16" /></span><span class="rt">{{ t.name }}<small>{{ t.office }} team · covers {{ t.coverage.join(', ') }}</small></span>
                  <span [class]="'tag ' + teamTone(t.status)">{{ w(t.status) }}</span></li>
              } @empty {
                <li><span class="ri"><app-icon name="users" [size]="16" /></span><span class="rt">Response team<small>None recorded for this barangay</small></span><span class="tag tone-slate">Unknown</span></li>
              }
            }
            <li><span class="ri"><app-icon name="box" [size]="16" /></span><span class="rt">Relief stock<small>Not recorded for this barangay</small></span><span class="tag tone-slate">Unknown</span></li>
            @if (detail()?.contacts !== null && detail()?.contacts !== undefined) {
              <li><span class="ri"><app-icon name="phone" [size]="16" /></span><span class="rt">Coordination contacts<small>{{ detail()!.contacts }} in the directory</small></span></li>
            }
          </ul>
          <p class="bnote foot">Capacity is what a center reports{{ r.capacity_source ? ' (' + r.capacity_source + ')' : '' }}, not checked space.</p>
        </section>

        <!-- 7 · Past disasters -->
        <section class="bcard rise d3" aria-labelledby="hs-h">
          <div class="bhead"><h2 id="hs-h">Past disasters</h2><span class="bnote">Recorded in Disasters</span></div>
          @if (detail()?.disasters; as ds) {
            <table class="dt">
              <thead><tr><th>Disaster</th><th class="n">Families affected</th><th class="n">Evacuated</th></tr></thead>
              <tbody>@for (d of ds.slice(0, 3); track d.id) {
                <tr><td>@if (canDisasters()) { <a [routerLink]="['/sakuna/disasters', d.id, 'affected']">{{ d.name }}</a> } @else { {{ d.name }} }<small>{{ d.started_on ? month(d.started_on) : 'Date not recorded' }}</small></td>
                  <td class="n">{{ d.families_affected === null ? '–' : few(d.families_affected) }}</td><td class="n">{{ d.evacuated === null ? '–' : few(d.evacuated) }}</td></tr>
              } @empty { <tr><td colspan="3" class="bnote">No disaster recorded for this barangay.</td></tr> }</tbody>
            </table>
          } @else {
            <p class="bempty">Disasters are not in your access.</p>
          }
          <h3 class="bsub">Incidents by month, last 12</h3>
          @if (trend(); as t) {
            <div class="cols" role="img" [attr.aria-label]="trendLabel()">
              @for (p of t; track p.start) { <span class="bar" [class.top]="p.top" [style.height.%]="p.h" [attr.title]="p.m + ': ' + p.count"></span> }
            </div>
            <div class="axis"><span>{{ t[0]?.m }}</span><span>{{ t[5]?.m }}</span><span>{{ t[t.length - 1]?.m }}</span></div>
          } @else {
            <p class="bempty grow">Incidents are not in your access.</p>
          }
          @if (canDisasters()) { <a class="lnk" routerLink="/sakuna/disasters">Open Disasters</a> }
        </section>
      </div>
    } @else {
      <p class="bempty">This barangay is not in your access.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .ib { display: contents; }
    .topbar { display: flex; flex-wrap: wrap; align-items: center; min-height: var(--ctl); justify-content: space-between; gap: var(--s-2); }
    .bk { display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-sm); color: var(--brand-700); text-decoration: none; }
    .bk:hover { text-decoration: underline; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--s-2); }
    .acts .btn { background: var(--white); }
    .rgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4); align-items: stretch; }
    .span2 { grid-column: span 2; }
    @media (max-width: 1100px) { .rgrid { grid-template-columns: minmax(0, 1fr); } .span2 { grid-column: auto; } }
    .lnk { margin-top: auto; align-self: flex-start; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); text-decoration: underline; text-underline-offset: 3px; }
    .grow { flex: 1 1 auto; }
    .muted { color: var(--muted); }
    /* readiness */
    .ring { display: flex; align-items: center; gap: var(--s-4); }
    .dial { position: relative; width: 132px; height: 132px; flex: none; }
    .dial svg { width: 100%; height: 100%; transform: rotate(-90deg); }
    .dial circle { fill: none; stroke-width: 3.4; }
    .dial .trk { stroke: var(--brand-100); }
    .dial .val { stroke: var(--brand-700); stroke-linecap: round; }
    .dial .val.faded { stroke: var(--muted); opacity: .5; }
    .dial .in { position: absolute; inset: 0; display: flex; flex-wrap: wrap; align-content: center; justify-content: center; align-items: baseline; gap: 0 var(--s-1); font-size: var(--fs-sm); color: var(--muted); }
    .dial .in b { font-size: var(--fs-3xl); font-weight: 600; color: var(--ink); line-height: 1; }
    .dial .in small { flex-basis: 100%; text-align: center; font-size: var(--fs-sm); }
    .rtext h3 { font-size: var(--fs-lg); font-weight: 600; color: var(--ink); margin-bottom: var(--s-1); }
    .rtext p { font-size: var(--fs-sm); color: var(--muted); }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .checks li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); }
    .cn { color: var(--ink); } .of { color: var(--muted); font-size: var(--fs-xs); }
    .st { width: 18px; height: 18px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; }
    .st.complete { background: var(--green); color: var(--white); }
    .st.open { border: 2px solid var(--gold); }
    .st.unknown { border: 2px dashed var(--muted); }
    /* sectors */
    .sec { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3) var(--s-6); }
    .sec li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1) var(--s-2); align-items: baseline; align-content: start; font-size: var(--fs-sm); }
    .sl { color: var(--ink); } .sv { color: var(--ink); font-weight: 500; white-space: nowrap; } .sv .bnote { font-weight: 400; }
    .sb { grid-column: 1 / -1; height: 8px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .sb span { display: block; height: 100%; border-radius: var(--r-pill); }
    .sec .full { grid-column: 1 / -1; }
    .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-3); }
    .tiles.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tiles > div { padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--paper); display: flex; flex-direction: column; gap: var(--s-1); min-width: 0; }
    .tiles b { font-size: var(--fs-2xl); font-weight: 600; color: var(--ink); line-height: 1.1; font-variant-numeric: tabular-nums; }
    .tiles span { font-size: var(--fs-xs); color: var(--muted); }
    @media (max-width: 700px) { .sec, .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .sec { grid-template-columns: minmax(0, 1fr); } }
    /* risk profile */
    .rows { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .rows > div { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: var(--s-2); align-items: baseline; font-size: var(--fs-sm); }
    .rows dt { color: var(--muted); } .rows dd { margin: 0; color: var(--ink); overflow-wrap: anywhere; }
    .tags { gap: var(--s-1); }
    .map { position: relative; flex: 1 1 auto; min-height: 150px; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--green-50); overflow: hidden; }
    .map svg { position: absolute; inset: 0; width: 100%; height: 100%; }
    .map line { stroke: var(--white); stroke-width: .6; }
    .pinm { position: absolute; width: 12px; height: 12px; border-radius: 50% 50% 50% 0; transform: translate(-50%, -100%) rotate(-45deg); border: 2px solid var(--white); box-shadow: var(--shadow-sm); }
    .pinm.fl, .k.fl { background: var(--rose); } .pinm.ot, .k.ot { background: var(--gold); }
    .legend { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); color: var(--muted); }
    .k { width: 10px; height: 10px; border-radius: var(--r-sm); display: inline-block; } .k.ot { margin-left: var(--s-2); }
    /* resources */
    .res { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .res li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--s-3); align-items: center; padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
    .ri { width: 32px; height: 32px; border-radius: var(--r-md); background: var(--paper); color: var(--brand-700); display: inline-flex; align-items: center; justify-content: center; }
    .rt { font-size: var(--fs-sm); color: var(--ink); min-width: 0; } .rt a { color: var(--ink); }
    .rt small { display: block; font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; }
    .foot { margin-top: auto; }
    /* past disasters */
    .dt { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    .dt th { text-align: left; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); padding: var(--s-2) var(--s-2); border-bottom: 1px solid var(--line); }
    .dt td { padding: var(--s-2); border-bottom: 1px solid var(--line); color: var(--ink); vertical-align: top; }
    .dt td a { color: var(--ink); } .dt td small { display: block; font-size: var(--fs-xs); color: var(--muted); }
    .dt .n { text-align: right; font-variant-numeric: tabular-nums; }
    .cols { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s-1); align-items: end; flex: 1 1 auto; min-height: 80px; }
    .bar { display: block; min-height: 3px; height: 3%; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--brand-200); align-self: end; }
    .bar.top { background: var(--brand-800); }
    .axis { display: flex; justify-content: space-between; font-size: var(--fs-2xs); color: var(--muted); }
    @media print { .topbar, .lnk { display: none; } }
  `,
})
export class RiskProfilePage {
  /** The barangay's id, from the route. */
  protected readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')), { initialValue: '' });
  private readonly access = inject(AccessService);
  private readonly api = inject(RiskProfileApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = RISK_BASE;
  protected readonly w = plainKey;
  protected readonly day = fmtDate;
  protected readonly few = small;
  protected readonly groupTone = GROUP_TONE;
  protected readonly month = monthYear;
  protected readonly gridX = [10, 20, 30, 40, 50, 60, 70, 80, 90];
  protected readonly gridY = [10, 20, 30, 40, 50];
  private readonly me = computed(() => this.access.current());
  protected readonly canView = computed(
    () => canOpenSub(this.me(), 'sakuna', 'barangay-preparedness') && can(this.me(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  protected readonly canAdvise = computed(
    () => canOpenSub(this.me(), 'sakuna', 'advisories-and-alerts') && can(this.me(), 'sakuna', 'Advisories & alerts', 'Edit advisory'),
  );
  protected readonly canVulnerability = computed(() => canOpenSub(this.me(), 'residents', 'household-vulnerability'));
  protected readonly canIncidents = computed(() => canOpenSub(this.me(), 'sakuna', 'incident-reports'));
  protected readonly canCentres = computed(() => canOpenSub(this.me(), 'sakuna', 'evacuation-centres'));
  protected readonly canDisasters = computed(() => canOpenSub(this.me(), 'sakuna', 'damage-and-needs'));

  private readonly data = signal<RiskProfiles | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private epoch = 0;

  protected readonly row = computed<RiskRow | null>(() => this.data()?.items[0] ?? null);
  protected readonly detail = computed(() => this.data()?.detail ?? null);
  /** Pins placed within the incidents' own bounds (no barangay outlines exist yet), with a margin. */
  protected readonly pins = computed(() => {
    const list = this.detail()?.incidents?.pins ?? [];
    if (!list.length) return [];
    const lats = list.map((p) => p.lat),
      lngs = list.map((p) => p.lng);
    const [a, b, c, d] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
    const span = (lo: number, hi: number, v: number) => (hi - lo < 1e-9 ? 50 : 12 + ((v - lo) / (hi - lo)) * 76);
    return list.map((p) => ({ flood: p.flood, x: span(c, d, p.lng), y: 100 - span(a, b, p.lat) }));
  });
  protected readonly subtitle = computed(() => {
    const r = this.row();
    if (!r) return 'Risk profile';
    return ['Risk profile', r.hazard || 'hazard not recorded', r.assessed_on ? 'assessed ' + fmtDate(r.assessed_on) : 'not assessed'].join(
      ' · ',
    );
  });
  protected readonly figures = computed<BannerFigure[]>(() => {
    const r = this.row();
    if (!r) return [];
    const p = r.people;
    const fig = (label: string, v: number | undefined): BannerFigure =>
      p ? { label, value: (v ?? 0).toLocaleString('en-PH') } : { label, value: 'Not in your access', missing: true };
    return [
      fig('Registered residents', p?.people),
      fig('Households', p?.households),
      fig('Families', p?.families),
      r.exposed_households === null
        ? { label: 'Exposed households', value: 'Not recorded', missing: true }
        : { label: 'Exposed households', value: r.exposed_households.toLocaleString('en-PH'), tone: 'danger' },
    ];
  });
  protected readonly checks = computed(() => {
    const r = this.row();
    if (!r) return [];
    const by = orderedChecks(r);
    // The office is the first word of the owner ("MSWDO Staff 2" → MSWDO); staff stay named by role.
    return CHECKS.map((c, i) => ({ ...c, status: by[i].status, office: by[i].owner ? by[i].owner.split(/\s+/)[0] : 'No owner yet' }));
  });
  protected readonly hazards = computed(() =>
    (this.row()?.hazard ?? '')
      .split(/[,;/]+/)
      .map((h) => h.trim())
      .filter(Boolean)
      .map((h) => h[0].toUpperCase() + h.slice(1)),
  );
  protected readonly sectors = computed(() => {
    const p = this.row()?.people;
    if (!p) return [];
    const t = (k: keyof typeof TONE_FILL) => TONE_FILL[k];
    const list = [
      { label: 'Children 0–17', n: p.children, color: 'var(--brand-800)' },
      { label: 'Senior citizens', n: p.seniors, color: 'var(--green)' },
      { label: 'Farmers', n: p.farmer, color: 'var(--brand-300)' },
      { label: 'Fisherfolk', n: p.fisherfolk, color: t('blue') },
      { label: '4Ps beneficiaries', n: p.four_ps, color: t('gold') },
      { label: 'Persons with disability', n: p.pwd, color: t('rose') },
      { label: 'Solo parents', n: p.solo_parent, color: t('purple') },
    ];
    return list.map((s) => {
      const share = (s.n / Math.max(1, p.people)) * 100;
      // The bar is the share, doubled so small sectors stay visible; a count under 5 shows no share.
      return { ...s, pct: Math.min(100, Math.max(s.n ? 3 : 0, share * 2)), share: s.n > 0 && s.n < 5 ? '' : Math.round(share) + '%' };
    });
  });
  protected readonly trend = computed(() => {
    const t = this.data()?.trend;
    if (!t) return null;
    const max = Math.max(1, ...t.points.map((p) => p.count));
    return t.points.map((p) => ({
      ...p,
      h: Math.max(3, (p.count / max) * 100),
      top: p.count > 0 && p.count === max,
      m: MONTHS[Number(p.start.slice(5, 7)) - 1] ?? '',
    }));
  });
  protected readonly trendLabel = computed(
    () => 'Incidents by month: ' + (this.trend() ?? []).map((p) => `${p.m} ${p.start.slice(0, 4)} ${p.count}`).join(', '),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      this.id();
      untracked(() => void this.load());
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.data.set(null);
    this.error.set('');
    if (!this.canView() || !this.id()) return;
    this.busy.set(true);
    try {
      const r = await this.api.one(this.id());
      if (epoch === this.epoch) this.data.set(r);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (e instanceof ApiError && (e.status === 403 || e.status === 404))
        this.data.set({ as_of: '', access: { people: false, incidents: false }, items: [], trend: null, detail: null });
      else this.error.set(e instanceof ApiError || e instanceof Error ? preparednessError(e) : 'Could not load the risk profile.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected riskTone(r: string) {
    return RISK_TONE[r] ?? 'tone-slate';
  }
  protected checkTone(s: string) {
    return 'tone-' + (PREPAREDNESS_CHECK_TONE[s] ?? 'slate');
  }
  protected word(r: RiskRow) {
    return readinessWord(r.readiness.complete);
  }
  protected wordTone(r: RiskRow) {
    const w = this.word(r);
    return w === 'Ready' ? 'tone-green' : w === 'Partly ready' ? 'tone-gold' : 'tone-rose';
  }
  protected groupWord(g: RiskGroup) {
    return GROUP_WORDS[g];
  }
  protected centreTone(s: string) {
    return s === 'open' ? 'tone-green' : s === 'full' ? 'tone-rose' : s === 'standby' ? 'tone-gold' : 'tone-slate';
  }
  protected teamTone(s: string) {
    return s === 'available' ? 'tone-green' : s === 'unknown' ? 'tone-slate' : 'tone-gold';
  }
  protected groupLine(r: RiskRow) {
    if (r.group === 'validated') return 'Validated · current to ' + (r.expires_on ? fmtDate(r.expires_on) : 'a date not recorded');
    return GROUP_WORDS[r.group];
  }
  protected print() {
    window.print();
  }
}
