import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { preparednessError } from '../../core/preparedness-api';
import { CHECKS, GROUP_WORDS, RiskProfiles, RiskProfileApi, RiskRow, readinessWord, small } from '../../core/risk-profile-api';
import { Icon } from '../../core/ui';
import { BannerFigure, PageFrame } from '../page-frame';
import { BOARD_STYLES } from './board-kit';
import { GROUP_TONE, RISK_BASE, RISK_TONE, SQUARES_STYLES, orderedChecks } from './risk-profiles-board';
import { PREPAREDNESS_CHECK_TONE } from '../../core/status';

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
    <a class="back" [routerLink]="[base, 'risk']">‹ Risk profiles</a>
    <app-page-frame [tab]="tab" active="barangay-preparedness" [title]="row() ? 'Barangay ' + row()!.barangay : 'Barangay risk profile'" [board]="true" [live]="true" icon="pin" [desc]="subtitle()" [figures]="figures()">
      @if (row(); as r) {
        <span inBanner class="ib">
          <span [class]="'pill plain ' + riskTone(r.risk)">{{ r.risk === 'unassessed' ? 'Risk not assessed' : w(r.risk) + ' risk · recorded' }}</span>
          <span [class]="'pill plain ' + groupTone[r.group]">{{ groupLine(r) }}</span>
          <a class="btn light" [routerLink]="[base, 'profile', r.barangay_id]"><app-icon name="check" [size]="16" />Open assessment</a>
          @if (canAdvise()) { <a class="btn light" routerLink="/sakuna/advisories-and-alerts/compose"><app-icon name="megaphone" [size]="16" />Draft advisory</a> }
          <button type="button" class="btn light" (click)="print()"><app-icon name="print" [size]="16" />Print</button>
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
        <section class="bcard rise d1" aria-labelledby="rd-h">
          <h2 id="rd-h">Preparedness readiness</h2>
          @if (r.group === 'unassessed') {
            <p class="bempty">No assessment yet, so readiness is not counted.</p>
          } @else {
            <div class="ring">
              <svg viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="15.9" /><circle class="val" [class.faded]="!r.readiness.counted" cx="18" cy="18" r="15.9" [attr.stroke-dasharray]="(r.readiness.complete / 5) * 100 + ' 100'" /></svg>
              <div>
                @if (r.readiness.counted) {
                  <p class="big"><b>{{ r.readiness.complete }}</b> of 5 complete</p>
                  <p [class]="'tag ' + wordTone(r)">{{ word(r) }}</p>
                } @else {
                  <p class="big muted">{{ r.group === 'stale' ? 'Review expired' : 'Not official yet' }}</p>
                  <p class="bnote">{{ r.group === 'stale' ? 'Last review ended ' + (r.expires_on ? day(r.expires_on) : 'on a date not recorded') + '; not counted until renewed.' : 'Counts once the assessment is validated.' }}</p>
                }
              </div>
            </div>
          }
          <ul class="checks">@for (c of checks(); track c.domain) {
            <li><span class="ct"><span class="t">{{ c.label }}</span><span class="s">{{ c.owner || 'No owner yet' }}</span></span>
              <span [class]="'tag ' + checkTone(c.status)">{{ c.status === 'unknown' ? 'Not reviewed' : w(c.status) }}</span></li>
          }</ul>
          <div class="bfoot"><a class="btn" [routerLink]="[base, 'planning']">Open Planning checks<app-icon name="arrow" [size]="16" /></a></div>
        </section>

        <section class="bcard rise d2 span2" aria-labelledby="vs-h">
          <h2 id="vs-h">Vulnerable sectors</h2>
          @if (r.people; as p) {
            <ul class="hbars">@for (s of sectors(); track s.label) {
              <li><span class="hl">{{ s.label }}</span><span class="hb" aria-hidden="true"><span [style.width.%]="s.pct"></span></span><span class="hv"><b>{{ few(s.n) }}</b> <span class="bnote">{{ p.people ? s.share : '–' }}</span></span></li>
            }
              <li class="na"><span class="hl">Pregnant or lactating</span><span class="bnote">Not in the registry; only evacuee lists record it.</span></li>
            </ul>
            <dl class="kvs four">
              <div><dt>Households with a senior</dt><dd>{{ few(p.households_with.senior) }}</dd></div>
              <div><dt>With a PWD</dt><dd>{{ few(p.households_with.pwd) }}</dd></div>
              <div><dt>With 4Ps</dt><dd>{{ few(p.households_with.four_ps) }}</dd></div>
              <div><dt>With a solo parent</dt><dd>{{ few(p.households_with.solo_parent) }}</dd></div>
            </dl>
            @if (canVulnerability()) { <div class="bfoot"><a class="btn" routerLink="/residents/household-vulnerability">Open Household vulnerability<app-icon name="arrow" [size]="16" /></a></div> }
          } @else {
            <p class="bempty">Not in your access. Registry counts need Residents › Resident registry for this barangay.</p>
          }
        </section>

        <section class="bcard rise d3" aria-labelledby="rk-h">
          <h2 id="rk-h">Risk profile</h2>
          <div class="wrap tags">@for (h of hazards(); track h) { <span class="tag tone-slate">{{ h }}</span> } @empty { <span class="bnote">Hazard not recorded</span> }</div>
          <dl class="kvs">
            <div><dt>Assessed</dt><dd>{{ r.assessed_on ? day(r.assessed_on) : 'Not recorded' }}</dd></div>
            <div><dt>Review until</dt><dd>{{ r.expires_on ? day(r.expires_on) : 'Not recorded' }}</dd></div>
            <div><dt>Exposed households</dt><dd>{{ r.exposed_households ?? 'Not recorded' }}</dd></div>
            <div><dt>Incidents, 12 months</dt><dd>{{ r.incidents_12mo ?? 'Not in your access' }}</dd></div>
          </dl>
          <h3 class="bsub">Gaps</h3>
          <p class="ptext">{{ r.gaps || 'None recorded' }}</p>
          @if (canIncidents()) { <div class="bfoot"><a class="btn" routerLink="/sakuna/incident-reports">Open Incident reports<app-icon name="arrow" [size]="16" /></a></div> }
        </section>

        <section class="bcard rise d3" aria-labelledby="rs-h">
          <h2 id="rs-h">Resources</h2>
          <dl class="kvs">
            <div><dt>Reported center places</dt><dd>{{ r.capacity ?? 'Not recorded' }}</dd></div>
            <div><dt>Exposed households</dt><dd>{{ r.exposed_households ?? 'Not recorded' }}</dd></div>
          </dl>
          @if (r.capacity !== null && r.exposed_households !== null) {
            <p class="bnote">{{ r.capacity >= r.exposed_households ? 'Reported places cover the exposed households.' : (r.exposed_households - r.capacity) + ' more households than reported places.' }}</p>
          }
          <h3 class="bsub">Assets on hand</h3>
          <p class="ptext">{{ r.assets || 'Not recorded' }}</p>
          <p class="bnote">Capacity is reported{{ r.capacity_source ? ' (' + r.capacity_source + ')' : '' }}, not checked space. Relief stock is not counted here.</p>
          @if (canCentres()) { <div class="bfoot"><a class="btn" routerLink="/sakuna/evacuation-centres">Open Evacuation centres<app-icon name="arrow" [size]="16" /></a></div> }
        </section>

        <section class="bcard rise d3" aria-labelledby="hs-h">
          <h2 id="hs-h">History</h2>
          @if (trend(); as t) {
            <p class="bnote">Incidents received each month</p>
            <div class="cols" role="img" [attr.aria-label]="trendLabel()">
              @for (p of t; track p.start) { <div class="col"><span class="bar" [style.height.%]="p.h"><b>{{ p.count || '' }}</b></span><span class="m">{{ p.m }}</span></div> }
            </div>
          } @else {
            <p class="bempty">Incidents are not in your access.</p>
          }
          @if (canDisasters()) { <div class="bfoot"><a class="btn" routerLink="/sakuna/damage-and-needs">Open Disasters<app-icon name="arrow" [size]="16" /></a></div> }
        </section>
      </div>
    } @else {
      <p class="bempty">This barangay is not in your access.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    SQUARES_STYLES +
    `
    .ib { display: contents; }
    .back { align-self: flex-start; font-size: var(--fs-sm); color: var(--brand-700); text-decoration: none; }
    .back:hover { text-decoration: underline; }
    .rgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4); align-items: stretch; }
    .span2 { grid-column: span 2; }
    @media (max-width: 1100px) { .rgrid { grid-template-columns: minmax(0, 1fr); } .span2 { grid-column: auto; } }
    .ring { display: flex; align-items: center; gap: var(--s-4); }
    .ring svg { width: 72px; height: 72px; flex: none; transform: rotate(-90deg); }
    .ring circle { fill: none; stroke-width: 3.6; }
    .ring .trk { stroke: var(--slate-50); }
    .ring .val { stroke: var(--green); stroke-linecap: round; }
    .ring .val.faded { stroke: var(--muted); opacity: .5; }
    .big { font-size: var(--fs-md); color: var(--ink); margin-bottom: var(--s-1); }
    .big b { font-size: var(--fs-2xl); font-weight: 600; }
    .big.muted { color: var(--muted); }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .checks li { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-1) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .bfoot { margin-top: auto; }
    .ct { flex: 1; min-width: 0; } .ct .t { display: block; color: var(--ink); font-size: var(--fs-sm); }
    .ct .s { display: block; color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }
    .hbars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); flex: 1 1 auto; justify-content: space-between; }
    .hbars li { display: grid; grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr) 6rem; align-items: center; gap: var(--s-3); font-size: var(--fs-sm); }
    .hbars li.na { grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr); }
    .hl { color: var(--ink); }
    .hb { height: 8px; border-radius: var(--r-pill); background: var(--slate-50); overflow: hidden; }
    .hb span { display: block; height: 100%; background: var(--brand); }
    .hv { text-align: right; white-space: nowrap; } .hv .bnote { margin-left: var(--s-1); } .hv b { font-weight: 500; color: var(--ink); }
    .kvs.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    @media (max-width: 700px) { .kvs.four { grid-template-columns: repeat(2, minmax(0, 1fr)); } .hbars li { grid-template-columns: minmax(0, 1fr) 5rem; } .hb { display: none; } }
    .tags { gap: var(--s-1); }
    .ptext { font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; }
    .cols { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s-1); align-items: end; flex: 1 1 auto; min-height: 120px; }
    .col { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-end; height: 100%; gap: var(--s-1); }
    .bar { display: flex; align-items: flex-start; justify-content: center; min-height: 2px; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--brand-200); }
    .bar b { font-size: var(--fs-2xs); font-weight: 500; color: var(--brand-800); transform: translateY(-110%); }
    .m { font-size: var(--fs-2xs); color: var(--muted); text-align: center; }
    @media print { .back, .btn { display: none; } }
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
      fig('People in the registry', p?.people),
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
    return CHECKS.map((c, i) => ({ ...c, owner: by[i].owner, status: by[i].status }));
  });
  protected readonly hazards = computed(() =>
    (this.row()?.hazard ?? '')
      .split(/[,;/]+/)
      .map((h) => h.trim())
      .filter(Boolean),
  );
  protected readonly sectors = computed(() => {
    const p = this.row()?.people;
    if (!p) return [];
    const list = [
      { label: 'Children (0–17)', n: p.children },
      { label: 'Senior citizens (60+)', n: p.seniors },
      { label: 'Farmers', n: p.farmer },
      { label: 'Fisherfolk', n: p.fisherfolk },
      { label: '4Ps beneficiaries', n: p.four_ps },
      { label: 'Persons with disability', n: p.pwd },
      { label: 'Solo parents', n: p.solo_parent },
    ];
    const max = Math.max(1, ...list.map((s) => s.n));
    return list.map((s) => ({
      ...s,
      pct: (s.n / max) * 100,
      share: s.n > 0 && s.n < 5 ? '' : Math.round((s.n / Math.max(1, p.people)) * 100) + '%',
    }));
  });
  protected readonly trend = computed(() => {
    const t = this.data()?.trend;
    if (!t) return null;
    const max = Math.max(1, ...t.points.map((p) => p.count));
    return t.points.map((p) => ({ ...p, h: (p.count / max) * 100, m: MONTHS[Number(p.start.slice(5, 7)) - 1] ?? '' }));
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
        this.data.set({ as_of: '', access: { people: false, incidents: false }, items: [], trend: null });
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
  protected groupLine(r: RiskRow) {
    if (r.group === 'validated') return 'Validated · current to ' + (r.expires_on ? fmtDate(r.expires_on) : 'a date not recorded');
    return GROUP_WORDS[r.group];
  }
  protected print() {
    window.print();
  }
}
