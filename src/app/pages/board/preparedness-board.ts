import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { fmtDate } from '../../core/dates';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { PreparednessApi, PreparednessBundle, preparednessError } from '../../core/preparedness-api';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { Pager } from '../pager';
import { PageFrame } from '../page-frame';
import { BOARD_STYLES, BoardTab, BoardTabs } from './board-kit';
import { PREPAREDNESS_CHECK_TONE, PREPAREDNESS_STATE_TONE } from '../../core/status';
import { PREPAREDNESS_VIEWS } from './risk-profiles-board';

const RISK_ORDER = ['high', 'moderate', 'low', 'unassessed'];
const RISK_TONE: Record<string, string> = { high: 'tone-rose', moderate: 'tone-gold', low: 'tone-green', unassessed: 'tone-slate' };
const BASE = '/sakuna/barangay-preparedness';

/**
 * FE-01 Sakuna › Barangay preparedness board (API builds). Everything shown is the server's assessment list
 * (`GET /staff/barangay-preparedness`, which carries each barangay's five planning checks). Editing, validation and
 * publication stay on the barangay's own profile and edit views, which the panel opens.
 */
@Component({
  selector: 'app-preparedness-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, Pager],
  template: `
    <app-page-frame [tab]="tab" active="barangay-preparedness" title="Barangay preparedness" [board]="true" [live]="true" icon="check" [desc]="desc">
      @if (top(); as t) { <a inBanner class="btn light" [routerLink]="openLink(t)"><app-icon name="check" [size]="16" />Open the top priority</a> }
      <div bannerAside class="season" aria-label="Season progress">
        <div class="shead"><span>Season progress</span><span><b>{{ count('validated') }}</b> of {{ rows().length }} validated</span></div>
        <div class="meter" aria-hidden="true">
          <span class="v" [style.width.%]="pct('validated')"></span><span class="p" [style.width.%]="pct('pending')"></span><span class="d" [style.width.%]="pct('draft')"></span>
        </div>
        <div class="slegend"><span>{{ count('pending') }} pending</span><span>{{ count('draft') }} drafts</span><span>{{ unassessed() }} not assessed</span></div>
      </div>
    </app-page-frame>
    <!-- One bar per page (owner, 11 Dec 2026): the sections are the bar; Status, Recorded risk and Sort are dropdowns on its row,
         and the list's pager sits at its right end. -->
    <div class="viewrow">
      <app-board-tabs label="Preparedness views" [tabs]="views" selected="registry" />
      @if (canView()) {
        <div class="vfields">
          <app-board-tabs field="Status" label="Filter by assessment" [tabs]="stateChips()" [(selected)]="state" />
          <label class="vfield"><span>Recorded risk</span>
            <select aria-label="Filter by recorded risk" (change)="risk.set($any($event.target).value)">
              @for (r of riskChips(); track r.value) { <option [value]="r.value" [selected]="risk() === r.value">{{ r.label }} ({{ r.count }})</option> }
            </select>
          </label>
          <label class="vfield"><span>Sort</span>
            <select aria-label="Sort" (change)="sort.set($any($event.target).value)">
              <option value="risk" [selected]="sort() === 'risk'">Risk first</option>
              <option value="name" [selected]="sort() === 'name'">A to Z</option>
            </select>
          </label>
          <app-pager [total]="shown().length" [size]="10" label="Pages of barangays" [(page)]="page" />
        </div>
      }
    </div>
    @if (canView()) {
      <div class="bsplit">
        <section class="bcard rise d2" aria-labelledby="pb-h" [attr.aria-busy]="busy()">
          <div class="bhead"><h2 id="pb-h">Barangays</h2>
            <span class="hright"><span class="bnote">{{ shown().length }} of {{ rows().length }}</span>
              <label class="vfield vsearch"><app-icon name="search" [size]="14" /><span class="sr-only">Search barangays</span>
                <input type="search" placeholder="Search barangay" [value]="find()" (input)="find.set($any($event.target).value)" /></label></span></div>
          <app-list-state [loading]="busy()" [error]="error()" [count]="shown().length" what="barangays" [empty]="rows().length ? 'No barangays match these filters.' : 'No barangay assessments yet.'" (retry)="load()" />
          @if (shown().length) {
            <div class="scroll-x"><table class="blist" style="min-width: 640px"><caption class="sr-only">Barangays</caption>
              <thead><tr><th>Barangay</th><th>Risk</th><th>Exposed</th><th>Actions done</th><th>Assessment</th></tr></thead>
              <tbody>@for (r of pageRows(); track r.assessment.id) {
                <!-- Owner (12 Dec 2026): a row opens the barangay's profile; pointing at a row (or tabbing to it) shows it in the panel. -->
                <tr class="go" [class.on]="r.assessment.id === picked()?.assessment?.id" (click)="openProfile(r)" (mouseenter)="picked.set(r)" (focusin)="picked.set(r)">
                  <td><a class="rowpick" [routerLink]="[base, 'profile', r.assessment.barangay_id]" (click)="$event.stopPropagation()"><span class="t">{{ r.assessment.barangay }}</span>
                    <span class="s">{{ r.assessment.hazard || 'Hazard not recorded' }}</span></a></td>
                  <td><span [class]="'tag ' + riskTone(r.assessment.risk)">{{ w(r.assessment.risk) }}</span></td>
                  <td>@if (r.assessment.exposed_households !== null) { <b class="num">{{ r.assessment.exposed_households }}</b> households } @else { <span class="bnote">Not recorded</span> }</td>
                  <td><div class="track mini"><span [style.width.%]="done(r) / r.assessment.actions.length * 100"></span></div><span class="s">{{ done(r) }} of {{ r.assessment.actions.length }}</span></td>
                  <td><span [class]="'tag ' + stateTone(r.assessment.validation.state)">{{ w(r.assessment.validation.state) }}</span>@if (r.freshness === 'stale') { <span class="tag tone-rose">Stale</span> }</td>
                </tr>
              }</tbody>
            </table></div>
          }
        </section>
        <aside class="bcard bpanel rise d3" aria-label="Selected barangay">
          @if (picked(); as r) {
            <div class="phead"><div><h2>{{ r.assessment.barangay }}</h2><p class="bnote">Last assessed {{ r.assessment.assessed_on ? day(r.assessment.assessed_on) : 'not recorded' }} · {{ w(r.freshness) }}</p></div>
              <span [class]="'tag ' + stateTone(r.assessment.validation.state)">{{ w(r.assessment.validation.state) }}</span></div>
            <div class="wrap tags"><span [class]="'tag ' + riskTone(r.assessment.risk)">{{ r.assessment.risk === 'unassessed' ? 'Risk not assessed' : w(r.assessment.risk) + ' risk' }}</span>
              @if (r.assessment.hazard) { <span class="tag tone-slate">{{ r.assessment.hazard }}</span> }</div>
            <dl class="kvs">
              <div><dt>Exposed households</dt><dd>{{ r.assessment.exposed_households ?? 'Not recorded' }}</dd></div>
              <div><dt>Proposed center places</dt><dd>{{ r.assessment.capacity ?? 'Not recorded' }}</dd></div>
              <div><dt>Review expiry</dt><dd>{{ r.assessment.expires_on ? day(r.assessment.expires_on) : 'Not recorded' }}</dd></div>
              <div><dt>Published</dt><dd>{{ r.assessment.publication ? 'Yes' : 'No' }}</dd></div>
            </dl>
            <h3 class="bsub">Assets on hand</h3>
            <p class="ptext">{{ r.assessment.assets || 'Not recorded' }}</p>
            <h3 class="bsub">Gaps</h3>
            <p class="ptext">{{ r.assessment.gaps || 'None recorded' }}</p>
            <h3 class="bsub">Planning checks</h3>
            <ul class="checks">@for (c of r.assessment.actions; track c.id) {
              <li><span class="ck" [class.ok]="c.status === 'complete'" aria-hidden="true"><app-icon [name]="c.status === 'complete' ? 'tick' : 'clock'" [size]="14" /></span>
                <span class="ct"><span class="t" [class.done]="c.status === 'complete'">{{ w(c.domain) }}</span><span class="s">{{ c.owner || 'No owner yet' }}</span></span>
                <span [class]="'tag ' + checkTone(c.status)">{{ w(c.status) }}</span></li>
            }</ul>
            <div class="bfoot">
              @if (canEdit()) { <a class="btn primary" [routerLink]="[base, 'edit', r.assessment.barangay_id]">{{ r.assessment.validation.state === 'draft' ? 'Continue the draft' : 'Edit the assessment' }}<app-icon name="arrow" [size]="16" /></a> }
              <a class="btn" [routerLink]="[base, 'profile', r.assessment.barangay_id]">Open the profile</a>
            </div>
          } @else {
            <p class="bempty">Select a barangay to see its assets, gaps and actions.</p>
          }
        </aside>
      </div>
    } @else {
      <p class="bempty">This page needs Barangay preparedness access. Ask an administrator for it.</p>
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .season { flex: 0 1 300px; min-width: 0; padding: var(--s-3) var(--s-4); border-radius: var(--r-lg); background: var(--on-brand-soft); border: 1px solid var(--on-brand-line); display: flex; flex-direction: column; gap: var(--s-2); position: relative; }
    .shead { display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); font-size: var(--fs-sm); color: var(--brand-100); }
    .shead b { font-size: var(--fs-xl); font-weight: 600; color: var(--white); }
    .meter { display: flex; height: 8px; border-radius: var(--r-pill); background: var(--on-brand-line); overflow: hidden; }
    .meter .v { background: var(--white); } .meter .p { background: var(--gold); } .meter .d { background: var(--gold-300); }
    .slegend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); color: var(--brand-100); }
    .num { font-weight: 500; color: var(--ink); }
    .track.mini { width: 110px; max-width: 100%; margin-bottom: var(--s-1); }
    .blist .s { white-space: nowrap; }
    td .tag + .tag { margin-left: var(--s-1); }
    .phead { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-2); }
    .tags { gap: var(--s-1); }
    .ptext { font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .checks li { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); }
    .ct { flex: 1; min-width: 0; } .ct .t { display: block; color: var(--ink); font-size: var(--fs-sm); } .ct .t.done { text-decoration: line-through; color: var(--muted); }
    .ct .s { display: block; color: var(--muted); font-size: var(--fs-xs); overflow-wrap: anywhere; }
    .ck { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--slate-50); color: var(--muted); }
    .ck.ok { background: var(--brand); color: var(--white); }
  `,
})
export class PreparednessBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(PreparednessApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = BASE;
  private readonly router = inject(Router);
  /** A row opens the barangay's preparedness profile, as its name link does. */
  protected openProfile(r: PreparednessBundle) {
    void this.router.navigate([BASE, 'profile', r.assessment.barangay_id]);
  }
  protected readonly w = plainKey;
  /** QA (10 Dec 2026): "10 Dec 2026", as dates read everywhere else, not the stored 2026-12-10. */
  protected readonly day = fmtDate;
  protected readonly views: BoardTab[] = PREPAREDNESS_VIEWS;
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'barangay-preparedness') &&
      can(this.access.current(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  protected readonly canEdit = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));

  private readonly all = signal<PreparednessBundle[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly state = signal('all');
  protected readonly risk = signal('all');
  protected readonly sort = signal<'risk' | 'name'>('risk');
  protected readonly picked = signal<PreparednessBundle | null>(null);
  private epoch = 0;

  /** The barangays in the person's current scope (the top bar's barangay picker). */
  protected readonly rows = computed(() => {
    const f = this.access.scopeFilter();
    return f === 'ALL' ? this.all() : this.all().filter((r) => r.assessment.barangay === f);
  });
  protected readonly stateChips = computed<BoardTab[]>(() => [
    { label: 'All', value: 'all', count: this.rows().length },
    ...['draft', 'pending', 'validated'].map((s) => ({ label: plainKey(s), value: s, count: this.count(s) })),
  ]);
  protected readonly riskChips = computed(() => [
    { label: 'All', value: 'all', count: this.rows().length },
    ...RISK_ORDER.map((r) => ({ label: plainKey(r), value: r, count: this.rows().filter((x) => x.assessment.risk === r).length })),
  ]);
  /** The search box: part of a barangay's name (owner, 12 Dec 2026). */
  protected readonly find = signal('');
  protected readonly shown = computed(() => {
    const s = this.state(),
      k = this.risk(),
      q = this.find().trim().toLowerCase();
    const list = this.rows().filter(
      (r) =>
        (s === 'all' || r.assessment.validation.state === s) &&
        (k === 'all' || r.assessment.risk === k) &&
        (!q || r.assessment.barangay.toLowerCase().includes(q)),
    );
    return this.sort() === 'name'
      ? [...list].sort((a, b) => a.assessment.barangay.localeCompare(b.assessment.barangay))
      : [...list].sort(byRisk);
  });
  protected readonly page = signal(0);
  protected readonly pageRows = computed(() => this.shown().slice(this.page() * 10, this.page() * 10 + 10));
  /** The first barangay by risk that is not yet validated. */
  protected readonly top = computed(() => [...this.rows()].sort(byRisk).find((r) => r.assessment.validation.state !== 'validated') ?? null);
  protected readonly unassessed = computed(() => this.rows().filter((r) => r.assessment.risk === 'unassessed').length);
  protected readonly desc = 'Each barangay’s preparedness for the season.';

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    // The panel shows the first row; a row that left the filtered list is replaced by the new first row.
    effect(() => {
      this.state();
      this.risk();
      this.sort();
      this.find();
      this.access.scopeFilter();
      untracked(() => this.page.set(0));
    });
    effect(() => {
      const list = this.pageRows();
      untracked(() => {
        const p = this.picked();
        if (!p || !list.some((r) => r.assessment.id === p.assessment.id)) this.picked.set(list[0] ?? null);
      });
    });
  }

  async load() {
    const epoch = ++this.epoch;
    this.all.set([]);
    this.error.set('');
    if (!this.canView()) return;
    this.busy.set(true);
    try {
      const out: PreparednessBundle[] = [];
      let cursor: string | undefined;
      // 27 barangays fit one page of 50; follow at most a few pages.
      for (let i = 0; i < 4; i++) {
        const page = await this.api.list({ limit: 50, cursor });
        if (epoch !== this.epoch) return;
        out.push(...page.items);
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      this.all.set(out);
    } catch (e) {
      if (epoch === this.epoch)
        this.error.set(e instanceof ApiError || e instanceof Error ? preparednessError(e) : 'Could not load the barangays.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected count(state: string) {
    return this.rows().filter((r) => r.assessment.validation.state === state).length;
  }
  protected pct(state: string) {
    const n = this.rows().length;
    return n ? (this.count(state) / n) * 100 : 0;
  }
  protected done(r: PreparednessBundle) {
    return r.assessment.actions.filter((a) => a.status === 'complete').length;
  }
  protected openLink(r: PreparednessBundle) {
    return [BASE, this.canEdit() ? 'edit' : 'profile', r.assessment.barangay_id];
  }
  protected riskTone(r: string) {
    return RISK_TONE[r] ?? 'tone-slate';
  }
  protected stateTone(s: string) {
    return 'tone-' + (PREPAREDNESS_STATE_TONE[s] ?? 'slate');
  }
  protected checkTone(s: string) {
    return 'tone-' + (PREPAREDNESS_CHECK_TONE[s] ?? 'slate');
  }
}

function byRisk(a: PreparednessBundle, b: PreparednessBundle) {
  return (
    RISK_ORDER.indexOf(a.assessment.risk) - RISK_ORDER.indexOf(b.assessment.risk) ||
    a.assessment.barangay.localeCompare(b.assessment.barangay)
  );
}
