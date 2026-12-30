import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { fmtDate, monthYear } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { PrintSection, printSheet } from '../../core/print';
import { PreparednessApi, PreparednessBundle, preparednessError } from '../../core/preparedness-api';
import { PREPAREDNESS_STEPS, checksComplete, evidenceCount, stepValues } from '../../core/preparedness-steps';
import { CHECKS, GROUP_WORDS, RiskGroup, RiskProfiles, RiskProfileApi, RiskRow, readinessWord, small } from '../../core/risk-profile-api';
import { Icon } from '../../core/ui';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES } from './board-kit';
import { GROUP_TONE, RISK_BASE, RISK_TONE, orderedChecks } from './risk-profiles-board';
import { PREPAREDNESS_CHECK_TONE, TONE_FILL } from '../../core/status';
import { BackLink } from '../back-link';
import { WhoCanNote } from '../live/who-can';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One barangay's risk profile (owner's pick A2, 11 Dec 2026): readiness, vulnerable sectors, the recorded risk, reported
 * resources and incidents by month, from `GET /staff/barangay-risk-profiles?barangay_id=`. A part the person may not see
 * says so and has no link. Editing stays on the assessment's own profile and edit views.
 */
@Component({
  selector: 'app-risk-profile-page',
  imports: [WhoCanNote, BackLink, PageFrame, RouterLink, Icon],
  template: `
    <div class="topbar">
      <a class="bk" [appBackLink]="[base, 'risk']" #bk="back"><app-icon name="back" [size]="14" />{{ bk.label('Barangay preparedness') }}</a>
      @if (row(); as r) {
        <span class="acts">
          <a class="btn small" [routerLink]="[base, 'profile', r.barangay_id]"><app-icon name="doc" [size]="16" />Open assessment</a>
          <!-- Sakuna review (23 Dec 2026): the advisory starts with this barangay's audience and hazard filled in. -->
          @if (canAdvise()) { <a class="btn small" routerLink="/sakuna/advisories-and-alerts/compose" [queryParams]="{ barangay: r.barangay_id, hazard: hazards()[0] || null }"><app-icon name="bell" [size]="16" />Draft advisory</a> }
          <button type="button" class="btn small" (click)="print()"><app-icon name="print" [size]="16" />Print</button>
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
      <p class="bempty">Needs Barangay preparedness access.</p>
    } @else if (busy()) {
      <p class="bempty" aria-busy="true">Loading the risk profile…</p>
    } @else if (error()) {
      <p class="bempty" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p>
    } @else if (row(); as r) {
      <!-- Owner (13 Dec 2026): Risk profiles, Registry and Planning are one flow; the barangay's page leads to its profile. -->
      <section class="bcard pp rise d1" aria-labelledby="pp-h">
        <div class="pphead">
          <span class="ppt"><h2 id="pp-h">Preparedness profile</h2><span class="bnote">{{ ppLine() }}</span></span>
          <a class="btn primary" [routerLink]="[base, cta().view, r.barangay_id]" [queryParams]="cta().q">{{ cta().label }}<app-icon name="chevron" [size]="14" /></a>
        </div>
        <ol class="ptiles" aria-label="Profile steps">
          @for (t of tiles(); track t.label; let i = $index) {
            <li><a [routerLink]="[base, 'profile', r.barangay_id]" [queryParams]="{ step: i + 1 }" [class.done]="t.done">
              <span class="pn" aria-hidden="true">@if (t.done) { <app-icon name="tick" [size]="12" /> } @else { {{ i + 1 }} }</span>
              <span class="pt">{{ t.label }}</span><small>{{ t.value }}</small></a></li>
          }
        </ol>
      </section>
      <div class="rgrid">
        <!-- 3 · Preparedness readiness -->
        <section class="bcard rise d1" aria-labelledby="rd-h">
          <div class="bhead"><h2 id="rd-h">Preparedness readiness</h2><span [class]="'tag dot ' + groupTone[r.group]">{{ groupWord(r.group) }}</span></div>
          @if (r.group === 'unassessed') {
            <p class="bempty">Not assessed yet.</p>
          } @else {
            <div class="ring">
              <span class="dial">
                <svg viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="15.9" /><circle class="val" [class.faded]="!r.readiness.counted" cx="18" cy="18" r="15.9" [attr.stroke-dasharray]="(r.readiness.complete / 5) * 100 + ' 100'" /></svg>
                <span class="in">@if (r.readiness.counted) { <b>{{ r.readiness.complete }}</b> of 5 <small>complete</small> } @else { <small>Not counted</small> }</span>
              </span>
              <div class="rtext">
                @if (r.readiness.counted) {
                  <h3>{{ word(r) }}</h3>
                  <!-- Test matrix F3.5 (24 Dec 2026): every check done reads so, never "0 checks are still open and 0 not reviewed yet". -->
                  <p>{{ checksWords(r.readiness) }}</p>
                } @else {
                  <h3 class="muted">{{ r.group === 'stale' ? 'Review expired' : 'Not official yet' }}</h3>
                  <p>{{ r.group === 'stale' ? 'The review ended ' + (r.expires_on ? day(r.expires_on) : '') + '. Renew it to count readiness again.' : 'Readiness is counted once the assessment is validated.' }}</p>
                  <app-who-can step="preparedness" [record]="r.barangay_id" [version]="r.group" [plain]="true" verb="validate it" orElse="a Super Admin who didn’t fill it in" />
                }
              </div>
            </div>
          }
          <ul class="checks">@for (c of checks(); track c.domain) {
            <li><span [class]="'st ' + c.status" aria-hidden="true">@if (c.status === 'complete') { <app-icon name="tick" [size]="12" /> }</span>
              <span class="cn">{{ c.label }}</span><span class="of">{{ c.office }}</span>
              <span [class]="'tag ' + checkTone(c.status)">{{ c.status === 'unknown' ? 'Not reviewed' : w(c.status) }}</span></li>
          }</ul>
          <a class="lnk" [routerLink]="[base, 'profile', r.barangay_id]" [queryParams]="{ step: 2 }">Open Planning checks</a>
        </section>

        <!-- 4 · Vulnerable sectors -->
        <section class="bcard rise d2 span2" aria-labelledby="vs-h">
          <div class="bhead"><h2 id="vs-h">Vulnerable sectors</h2>@if (r.people; as p) { <span class="bnote">Of {{ p.people.toLocaleString('en-PH') }} registered residents. One person can be in several groups.</span> }</div>
          @if (r.people; as p) {
            <ul class="sec">
              @for (s of sectors(); track s.label) {
                <li><span class="sl">{{ s.label }}</span><span class="sv">{{ few(s.n) }}@if (s.share) { <span class="bnote"> · {{ s.share }}</span> }</span>
                  <span class="sb" aria-hidden="true"><span [style.width.%]="s.pct" [style.background]="s.color"></span></span></li>
              }
              <li class="na"><span class="sl">Pregnant and lactating</span><span class="bnote">Not in the registry</span>
                <span class="bnote full">Only recorded on evacuee lists during a disaster.</span></li>
            </ul>
            <div class="tiles">
              <div><b>{{ few(p.households_with.senior) }}</b><span>Households with a senior</span></div>
              <div><b>{{ few(p.households_with.pwd) }}</b><span>With a PWD</span></div>
              <div><b>{{ few(p.households_with.four_ps) }}</b><span>4Ps households</span></div>
              <div><b>{{ few(p.households_with.solo_parent) }}</b><span>Solo-parent households</span></div>
            </div>
            @if (canVulnerability()) { <a class="lnk" routerLink="/residents/household-vulnerability">Open Household vulnerability</a> }
          } @else {
            <p class="bempty grow">You don’t have access to this.</p>
          }
        </section>

        <!-- 5 · Risk profile -->
        <section class="bcard rise d3" aria-labelledby="rk-h">
          <div class="bhead"><h2 id="rk-h">Risk profile</h2><span [class]="'tag ' + riskTone(r.risk)">{{ r.risk === 'unassessed' ? 'Not assessed' : w(r.risk) + ' risk' }}</span></div>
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
            <p class="bnote">{{ inc.located }} of {{ inc.total }} incidents in the last 12 months are on the map.</p>
          } @else {
            <p class="bempty grow">You don’t have access to this.</p>
          }
          @if (canIncidents()) { <a class="lnk" routerLink="/sakuna/incident-reports" [queryParams]="{ barangay: r.barangay }">Open Incident reports</a> }
        </section>

        <!-- 6 · Resources -->
        <section class="bcard rise d3" aria-labelledby="rs-h">
          <h2 id="rs-h">Resources</h2>
          <div class="tiles two">
            <div><b>{{ r.capacity ?? '–' }}</b><span>Reported capacity</span></div>
            <div><b>{{ r.exposed_households ?? '–' }}</b><span>Exposed households</span></div>
          </div>
          <ul class="res">
            @if (detail()?.centres; as cs) {
              @for (c of cs; track c.id) {
                <li><span class="ri"><app-icon name="building" [size]="16" /></span>
                  <span class="rt">@if (canCentres()) { <a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a> } @else { {{ c.name }} }</span>
                  <span [class]="'tag ' + centreTone(c.status)">{{ w(c.status) }}</span></li>
              } @empty {
                <li><span class="ri"><app-icon name="building" [size]="16" /></span><span class="rt">Evacuation center</span><span class="tag tone-slate">None</span></li>
              }
            } @else {
              <li><span class="ri"><app-icon name="building" [size]="16" /></span><span class="rt">Evacuation centers</span><span class="tag tone-slate">No access</span></li>
            }
            @if (detail()?.teams; as ts) {
              @for (t of ts; track t.name) {
                <li><span class="ri"><app-icon name="users" [size]="16" /></span><span class="rt">{{ t.name }}</span><span [class]="'tag ' + teamTone(t.status)">{{ w(t.status) }}</span></li>
              } @empty {
                <li><span class="ri"><app-icon name="users" [size]="16" /></span><span class="rt">Response team</span><span class="tag tone-slate">None</span></li>
              }
            } @else {
              <li><span class="ri"><app-icon name="users" [size]="16" /></span><span class="rt">Response team</span><span class="tag tone-slate">No access</span></li>
            }
            <li><span class="ri"><app-icon name="box" [size]="16" /></span><span class="rt">Relief stock</span><span class="tag tone-slate">Unknown</span></li>
            @if (detail()?.contacts !== null && detail()?.contacts !== undefined) {
              <li><span class="ri"><app-icon name="phone" [size]="16" /></span><span class="rt">Coordination contacts</span><span class="tag tone-green">{{ detail()!.contacts }} listed</span></li>
            } @else {
              <li><span class="ri"><app-icon name="phone" [size]="16" /></span><span class="rt">Coordination contacts</span><span class="tag tone-slate">No access</span></li>
            }
          </ul>
          <p class="bnote foot">Capacity is what each center reports. It has not been checked on site.</p>
        </section>

        <!-- 7 · Past disasters -->
        <section class="bcard rise d3" aria-labelledby="hs-h">
          <h2 id="hs-h">Past disasters</h2>
          @if (detail()?.disasters; as ds) {
            <table class="dt">
              <thead><tr><th>Disaster</th><th class="n">Families affected</th><th class="n">Evacuated</th></tr></thead>
              <tbody>@for (d of ds.slice(0, 3); track d.id) {
                <tr><td>@if (canDisasters()) { <a [routerLink]="['/sakuna/disasters', d.id, 'affected']">{{ d.name }}</a> } @else { {{ d.name }} }<small>{{ d.started_on ? month(d.started_on) : '–' }}</small></td>
                  <td class="n">{{ d.families_affected === null ? '–' : few(d.families_affected) }}</td><td class="n">{{ d.evacuated === null ? '–' : few(d.evacuated) }}</td></tr>
              } @empty { <tr><td colspan="3" class="bnote">None recorded.</td></tr> }</tbody>
            </table>
            @if (ds.length) { <p class="bnote">Evacuated families are not linked to a barangay yet.</p> }
          } @else {
            <p class="bempty">You don’t have access to this.</p>
          }
          <h3 class="bsub">Incidents by month, last 12</h3>
          @if (quiet()) {
            <p class="bempty grow mid">None in the last 12 months.</p>
          } @else if (trend(); as t) {
            <div class="cols" role="img" [attr.aria-label]="trendLabel()">
              @for (p of t; track p.start) { <span class="bar" [class.top]="p.top" [style.height.%]="p.h" [attr.title]="p.m + ': ' + p.count"></span> }
            </div>
            <div class="axis"><span>{{ t[0]?.m }}</span><span>{{ t[5]?.m }}</span><span>{{ t[t.length - 1]?.m }}</span></div>
          } @else {
            <p class="bempty grow">You don’t have access to this.</p>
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
    /* Preparedness profile card: the four steps as tiles and one button (owner, 13 Dec 2026). */
    .pp { border: 2px solid var(--brand); }
    .pphead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
    .ppt { display: flex; flex-direction: column; gap: var(--s-0); min-width: 0; }
    .pphead .btn { display: inline-flex; align-items: center; gap: var(--s-1); }
    .ptiles { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-2); }
    .ptiles a { height: 100%; display: flex; flex-direction: column; gap: var(--s-1); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--paper); color: var(--ink); text-decoration: none; }
    .ptiles a:hover { border-color: var(--brand-200); }
    .pn { width: var(--s-5); height: var(--s-5); border-radius: var(--r-pill); display: inline-flex; align-items: center; justify-content: center; background: var(--slate-50); color: var(--muted); font-size: var(--fs-xs); font-weight: 500; }
    .ptiles a.done .pn { background: var(--brand); color: var(--white); }
    .pt { font-size: var(--fs-sm); font-weight: 500; }
    .ptiles small { font-size: var(--fs-xs); color: var(--muted); }
    @media (max-width: 900px) { .ptiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .span2 { grid-column: span 2; }
    @media (max-width: 1100px) {
      .rgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      /* Across the page: the ring beside its checks; the last card takes the whole row. */
      .rgrid > :first-child, .rgrid > :last-child { grid-column: 1 / -1; }
      .rgrid > :first-child { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); align-items: center; }
      .rgrid > :first-child > * { grid-column: 1 / -1; } .rgrid > :first-child > .ring { grid-column: 1; } .rgrid > :first-child > .checks { grid-column: 2; }
    }
    @media (max-width: 700px) { .rgrid { grid-template-columns: minmax(0, 1fr); } .rgrid > * { grid-column: 1 !important; } .rgrid > :first-child { display: flex; align-items: stretch; } }
    .lnk { margin-top: auto; align-self: flex-start; font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); text-decoration: underline; text-underline-offset: 3px; }
    .grow { flex: 1 1 auto; } .mid { display: grid; place-content: center; text-align: center; }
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
    .res { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; flex: 1 1 auto; }
    .res li { flex: 1 1 auto; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--s-3); align-items: center; padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
    .ri { width: 32px; height: 32px; border-radius: var(--r-md); background: var(--paper); color: var(--brand-700); display: inline-flex; align-items: center; justify-content: center; }
    .rt { font-size: var(--fs-sm); color: var(--ink); min-width: 0; } .rt a { color: var(--ink); }
    .rt small { display: block; font-size: var(--fs-xs); color: var(--muted); overflow-wrap: anywhere; }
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
  private readonly prep = inject(PreparednessApi);
  /** The barangay's assessment and its audit history count, for the Preparedness profile card. */
  protected readonly bundle = signal<PreparednessBundle | null>(null);
  private readonly events = signal('');
  protected readonly canEdit = computed(() => this.canView() && can(this.me(), 'sakuna', 'Barangay preparedness', 'Edit'));
  protected readonly tiles = computed(() => {
    const b = this.bundle();
    const vals = b ? stepValues(b, this.events()) : PREPAREDNESS_STEPS.map(() => 'Open to see');
    const a = b?.assessment;
    const done = [
      !!a && evidenceCount(a) === 13,
      !!a && checksComplete(a) === a.actions.length && a.actions.length > 0,
      !!a?.publication,
      this.events() !== '' && this.events() !== '0',
    ];
    return PREPAREDNESS_STEPS.map((label, i) => ({ label, value: vals[i], done: done[i] }));
  });
  /** One button: start or continue the assessment where editing is allowed, otherwise open the profile. */
  protected readonly cta = computed(() => {
    const a = this.bundle()?.assessment;
    const fresh = !!a && !evidenceCount(a);
    const draft = !!a && !fresh && a.validation.state === 'draft' && !a.publication;
    if (this.canEdit() && (fresh || draft)) return { label: fresh ? 'Start the assessment' : 'Continue the draft', view: 'edit', q: {} };
    return { label: 'Open preparedness profile', view: 'profile', q: {} };
  });
  protected readonly ppLine = computed(() => {
    const b = this.bundle();
    if (!b) return 'The assessment in four steps: evidence, planning checks, validation and publication, and its history.';
    const a = b.assessment;
    if (!evidenceCount(a)) return 'No assessment yet. Start with the evidence, then the five planning checks.';
    return `Assessment ${this.w(a.validation.state).toLowerCase()} · ${evidenceCount(a)} of 13 evidence fields · ${checksComplete(a)} of ${a.actions.length} planning checks`;
  });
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
    return [r.hazard || 'Hazard not recorded', r.assessed_on ? 'assessed ' + fmtDate(r.assessed_on) : 'not assessed'].join(' · ');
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
    return CHECKS.map((c, i) => ({ ...c, status: by[i].status, office: by[i].owner ? by[i].owner.split(/\s+/)[0] : 'No owner' }));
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
  /** No incident in any of the twelve months: said in words, not as twelve empty bars (30 Dec 2026). */
  protected readonly quiet = computed(() => this.trend()?.every((p) => p.count === 0) ?? false);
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
    this.bundle.set(null);
    this.events.set('');
    this.error.set('');
    if (!this.canView() || !this.id()) return;
    this.busy.set(true);
    try {
      const r = await this.api.one(this.id());
      if (epoch === this.epoch) this.data.set(r);
      if (epoch === this.epoch && r.items.length) void this.loadProfile(epoch);
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (e instanceof ApiError && (e.status === 403 || e.status === 404))
        this.data.set({ as_of: '', access: { people: false, incidents: false }, items: [], trend: null, detail: null });
      else this.error.set(e instanceof ApiError || e instanceof Error ? preparednessError(e) : 'Could not load the risk profile.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  /** The card's figures; if they cannot be read, the card still opens the profile, which says why. */
  private async loadProfile(epoch: number) {
    try {
      const [b, h] = await Promise.all([this.prep.get(this.id()), this.prep.history(this.id())]);
      if (epoch !== this.epoch) return;
      this.bundle.set(b);
      this.events.set(h.items.length + (h.next_cursor ? '+' : ''));
    } catch {
      /* The profile itself shows the reason. */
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
  /** F3.5: the planning checks in a sentence: all done, or what is still open and not reviewed (a zero part is left out). */
  protected checksWords(x: { complete: number; open: number; unknown: number }) {
    if (!x.open && !x.unknown) return x.complete === 5 ? 'All five checks are done.' : 'All checks are done.';
    const open = x.open ? x.open + (x.open === 1 ? ' check is still open' : ' checks are still open') : '',
      unknown = x.unknown ? x.unknown + ' not reviewed yet' : '';
    return [open, unknown].filter(Boolean).join(' and ') + '.';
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
    if (r.group === 'validated') return r.expires_on ? 'Validated until ' + fmtDate(r.expires_on) : 'Validated';
    return GROUP_WORDS[r.group];
  }
  /** P9 (25 Dec 2026): every card of the page as a clean A4 sheet, as the other Sakuna pages print; never the page itself. */
  protected print() {
    const r = this.row();
    if (!r) return;
    const no = 'Not in your access.',
      d = this.detail(),
      p = r.people,
      trend = this.data()?.trend;
    const count = (n: number | null) => (n === null ? 'Not recorded' : n.toLocaleString('en-PH'));
    const named = (kind: string, list: { name: string; status: string }[] | null | undefined) =>
      list?.length ? list.map((x) => [x.name, this.w(x.status)]) : [[kind, list ? 'None' : no]];
    const sections: PrintSection[] = [
      {
        title: 'Preparedness readiness',
        lines: [
          r.group === 'unassessed'
            ? 'Not assessed yet.'
            : r.readiness.counted
              ? `${this.word(r)}: ${r.readiness.complete} of 5 complete. ${this.checksWords(r.readiness)}`
              : this.groupWord(r.group) + '. Readiness is counted once the assessment is validated and current.',
        ],
        heads: ['Planning check', 'Office', 'Status'],
        rows: this.checks().map((c) => [c.label, c.office, c.status === 'unknown' ? 'Not reviewed' : this.w(c.status)]),
        empty: 'No planning checks.',
      },
      {
        title: 'Vulnerable sectors',
        lines: p ? ['Of ' + count(p.people) + ' registered residents. One person can be in several groups.'] : [],
        heads: ['Group', 'Number', 'Share of residents'],
        rows: p
          ? [
              ...this.sectors().map((s) => [s.label, this.few(s.n), s.share]),
              ['Households with a senior', this.few(p.households_with.senior), ''],
              ['Households with a PWD', this.few(p.households_with.pwd), ''],
              ['4Ps households', this.few(p.households_with.four_ps), ''],
              ['Solo-parent households', this.few(p.households_with.solo_parent), ''],
            ]
          : [],
        empty: no,
      },
      {
        title: 'Recorded risk',
        heads: ['What', 'Recorded'],
        rows: [
          ['Risk', r.risk === 'unassessed' ? 'Not assessed' : this.w(r.risk)],
          ['Hazards', this.hazards().join(', ') || 'Not recorded'],
          ['Assessed', r.assessed_on ? fmtDate(r.assessed_on) : 'Not recorded'],
          ['Review by', r.expires_on ? fmtDate(r.expires_on) : 'Not recorded'],
          ['Gaps', r.gaps || 'None recorded'],
        ],
        empty: '',
      },
      {
        title: 'Resources',
        lines: ['Capacity is what each center reports. It has not been checked on site.'],
        heads: ['Resource', 'Reported'],
        rows: [
          ['Reported capacity', count(r.capacity)],
          ['Exposed households', count(r.exposed_households)],
          ...named('Evacuation centers', d?.centres),
          ...named('Response teams', d?.teams),
          ['Coordination contacts', typeof d?.contacts === 'number' ? d.contacts + ' listed' : no],
        ],
        empty: '',
      },
      {
        title: 'Past disasters',
        heads: ['Disaster', 'Started', 'Families affected', 'Evacuated'],
        rows: (d?.disasters ?? []).map((x) => [
          x.name,
          x.started_on ? monthYear(x.started_on) : 'Not recorded',
          x.families_affected === null ? 'Not recorded' : this.few(x.families_affected),
          x.evacuated === null ? 'Not recorded' : this.few(x.evacuated),
        ]),
        empty: d?.disasters ? 'None recorded.' : no,
      },
      {
        title: 'Incidents by month, last 12',
        heads: ['Month', 'Incidents'],
        rows: (trend?.points ?? []).map((x) => [monthYear(x.start), x.count]),
        empty: trend ? 'No incidents.' : no,
      },
    ];
    printSheet({
      title: 'Barangay ' + r.barangay + ': risk profile',
      lines: [
        this.subtitle(),
        this.groupLine(r),
        this.figures()
          .map((x) => x.label + ': ' + x.value)
          .join(' · '),
      ],
      heads: [],
      rows: [],
      empty: '',
      by: this.access.current().role,
      sections,
    });
  }
}
