import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiError } from '../../core/api-client';
import { tabByKey } from '../../core/nav';
import { plainKey } from '../../core/plain-words';
import { PlanningCheck, PreparednessApi, PreparednessBundle, preparednessError } from '../../core/preparedness-api';
import { CHECKS } from '../../core/risk-profile-api';
import { PREPAREDNESS_CHECK_TONE } from '../../core/status';
import { Icon } from '../../core/ui';
import { ListState } from '../live/live-bits';
import { PageFrame } from '../page-frame';
import { FilterPanel } from '../filter-panel';
import { BOARD_STYLES, BoardTabs } from './board-kit';
import { TABLE_STYLES, TableFoot, TableSearch } from './table-tools';
import { PREPAREDNESS_VIEWS, RISK_BASE } from './risk-profiles-board';

/** One planning check with the barangay it belongs to. */
interface CheckRow extends PlanningCheck {
  barangay: string;
  barangay_id: string;
}
const STATUS_ORDER = ['unknown', 'open', 'complete'];

/**
 * Sakuna › Barangay preparedness › Planning (API builds). Owner (12 Dec 2026): the same page as Risk profiles and the
 * Registry, with the same views bar on the left and the same names. Every barangay's five planning checks, from the
 * assessment list (`GET /staff/barangay-preparedness`); a row opens the barangay's planning checks (Step 3).
 */
@Component({
  selector: 'app-planning-board',
  imports: [PageFrame, BoardTabs, RouterLink, Icon, ListState, FilterPanel, TableSearch, TableFoot],
  template: `
    <app-page-frame [tab]="tab" active="barangay-preparedness" title="Barangay preparedness" [board]="true" [live]="true" icon="check" [desc]="desc">
      <div bannerAside class="season" aria-label="Planning progress">
        <div class="shead"><span>Planning checks</span><span><b>{{ tally().complete }}</b> of {{ checks().length }} complete</span></div>
        <div class="meter" aria-hidden="true">
          <span class="v" [style.width.%]="pct(tally().complete)"></span><span class="p" [style.width.%]="pct(tally().open)"></span>
        </div>
        <div class="slegend"><span>{{ tally().open }} open</span><span>{{ tally().unknown }} not reviewed</span><span>{{ unassigned() }} without an owner</span></div>
      </div>
    </app-page-frame>
    <!-- The sections are the bar; the list's search, filters and pages sit in its card (owner, 12 Dec 2026, option B). -->
    <div class="viewrow">
      <app-board-tabs label="Preparedness views" [tabs]="views" selected="planning" />
    </div>
    @if (canView()) {
      <div class="rgrid">
        <section class="bcard tcard rise d2" aria-labelledby="pl-h" [attr.aria-busy]="busy()">
          <div class="bhead"><h2 id="pl-h">Planning checks</h2><span class="tcount">{{ checks().length }}</span></div>
          <div class="ttools">
            <app-table-search label="Search planning checks" placeholder="Search barangay, owner or evidence" [(value)]="find" />
            <app-filter-panel align="right" [active]="filtersOn()" [results]="shown().length" [noun]="['check', 'checks']" (clear)="clearFilters()">
              <label class="fl"><span>Area</span>
                <select aria-label="Filter by area" (change)="area.set($any($event.target).value)">
                  <option value="all" [selected]="area() === 'all'">All</option>
                  @for (c of areas; track c.domain) { <option [value]="c.domain" [selected]="area() === c.domain">{{ c.label }}</option> }
                </select></label>
              <label class="fl"><span>Status</span>
                <select aria-label="Filter by status" (change)="status.set($any($event.target).value)">
                  <option value="unresolved" [selected]="status() === 'unresolved'">Unresolved</option>
                  <option value="all" [selected]="status() === 'all'">All</option>
                  @for (s of statuses; track s) { <option [value]="s" [selected]="status() === s">{{ w(s) }}</option> }
                </select></label>
            </app-filter-panel>
          </div>
          <app-list-state [loading]="busy()" [error]="error()" [count]="shown().length" what="planning checks" [empty]="checks().length ? 'No checks match these filters.' : 'No barangay assessments yet.'" (retry)="load()" />
          @if (shown().length) {
            <div class="scroll-x"><table class="blist tlist" style="min-width: 700px"><caption class="sr-only">Planning checks</caption>
              <thead><tr><th>Barangay</th><th>Area</th><th>Status</th><th>Owner</th><th>Evidence</th><th class="tgo"><span class="sr-only">Open</span></th></tr></thead>
              <tbody>@for (c of pageRows(); track c.id) {
                <!-- A row opens the barangay's planning checks, as its name link does. -->
                <tr class="go" (click)="open(c)">
                  <td><a class="rowpick tname" [routerLink]="link(c)" [queryParams]="{ step: 3 }" (click)="$event.stopPropagation()"><span class="tav" aria-hidden="true">{{ c.barangay.charAt(0) }}</span><span class="t">{{ c.barangay }}</span></a></td>
                  <td class="nowrap">{{ w(c.domain) }}</td>
                  <td class="nowrap"><span [class]="'tag dot ' + tone(c.status)">{{ w(c.status) }}</span></td>
                  <td>@if (c.owner) { {{ c.owner }} } @else { <span class="bnote">Unassigned</span> }</td>
                  <td class="ev">@if (c.evidence) { {{ c.evidence }} } @else { <span class="bnote">Not recorded</span> }</td>
                  <td class="tgo"><span aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></td>
                </tr>
              }</tbody>
            </table></div>
            <app-table-foot [total]="shown().length" [size]="10" label="Pages of planning checks" [(page)]="page" />
          }
        </section>
        <section class="bcard rise d3" aria-labelledby="pa-h">
          <h2 id="pa-h">Checks by area</h2>
          <p class="bnote">Every barangay in your access, {{ rows().length }} in all.</p>
          <ul class="bars">@for (a of byArea(); track a.domain) {
            <li><div class="bl"><span>{{ a.label }}</span><span class="bnote">{{ a.complete }} of {{ a.n }} complete</span></div>
              <div class="seg" aria-hidden="true"><span class="c" [style.flex-grow]="a.complete"></span><span class="o" [style.flex-grow]="a.open"></span><span class="u" [style.flex-grow]="a.unknown"></span></div></li>
          }</ul>
          <div class="legend"><span><i class="c"></i>Complete</span><span><i class="o"></i>Open</span><span><i class="u"></i>Not reviewed</span></div>
          <h3 class="bsub">All checks</h3>
          <dl class="kvs">
            <div><dt>Complete</dt><dd>{{ tally().complete }}</dd></div>
            <div><dt>Open</dt><dd>{{ tally().open }}</dd></div>
            <div><dt>Not reviewed</dt><dd>{{ tally().unknown }}</dd></div>
            <div><dt>Without an owner</dt><dd>{{ unassigned() }}</dd></div>
          </dl>
        </section>
      </div>
    } @else {
      <p class="bempty">This page needs Barangay preparedness access. Ask an administrator for it.</p>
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
    .meter .v { background: var(--white); } .meter .p { background: var(--gold); }
    .slegend { display: flex; flex-wrap: wrap; gap: var(--s-1) var(--s-3); font-size: var(--fs-xs); color: var(--brand-100); }
    .rgrid { display: grid; grid-template-columns: minmax(0, 2.4fr) minmax(18rem, 1fr); gap: var(--s-4); align-items: start; }
    @media (max-width: 1100px) { .rgrid { grid-template-columns: minmax(0, 1fr); } }
    .ev { max-width: 22rem; overflow-wrap: anywhere; }
    .nowrap { white-space: nowrap; }
    .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-3); }
    .bl { display: flex; justify-content: space-between; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); margin-bottom: var(--s-1); }
    .seg { display: flex; height: 8px; border-radius: var(--r-pill); overflow: hidden; background: var(--slate-50); }
    .seg .c, .legend .c { background: var(--green); } .seg .o, .legend .o { background: var(--gold); } .seg .u, .legend .u { background: var(--line); }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s-3); font-size: var(--fs-xs); color: var(--muted); }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: var(--r-sm); margin-right: var(--s-1); vertical-align: middle; }
  `,
})
export class PlanningBoard {
  private readonly access = inject(AccessService);
  private readonly api = inject(PreparednessApi);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly base = RISK_BASE;
  protected readonly views = PREPAREDNESS_VIEWS;
  protected readonly areas = CHECKS;
  protected readonly statuses = STATUS_ORDER;
  protected readonly w = plainKey;
  protected readonly desc = 'Owners and evidence for the five planning areas of each barangay.';
  protected readonly canView = computed(
    () =>
      canOpenSub(this.access.current(), 'sakuna', 'barangay-preparedness') &&
      can(this.access.current(), 'sakuna', 'Barangay preparedness', 'View'),
  );
  protected readonly canEdit = computed(() => this.canView() && can(this.access.current(), 'sakuna', 'Barangay preparedness', 'Edit'));

  private readonly all = signal<PreparednessBundle[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly area = signal('all');
  protected readonly status = signal('unresolved');
  /** The search box: part of a barangay's name, an owner or the evidence. */
  protected readonly find = signal('');
  protected readonly page = signal(0);
  private epoch = 0;

  /** The barangays in the person's current scope (the top bar's barangay picker). */
  protected readonly rows = computed(() => {
    const f = this.access.scopeFilter();
    return f === 'ALL' ? this.all() : this.all().filter((r) => r.assessment.barangay === f);
  });
  /** Every check, barangays A to Z and the five areas in their fixed order. */
  protected readonly checks = computed<CheckRow[]>(() =>
    [...this.rows()]
      .sort((a, b) => a.assessment.barangay.localeCompare(b.assessment.barangay))
      .flatMap((r) =>
        CHECKS.flatMap((c) => r.assessment.actions.filter((x) => x.domain === c.domain)).map((x) => ({
          ...x,
          barangay: r.assessment.barangay,
          barangay_id: r.assessment.barangay_id,
        })),
      ),
  );
  protected readonly shown = computed(() => {
    const a = this.area(),
      s = this.status(),
      q = this.find().trim().toLowerCase();
    return this.checks().filter(
      (c) =>
        (a === 'all' || c.domain === a) &&
        (s === 'all' || (s === 'unresolved' ? c.status !== 'complete' : c.status === s)) &&
        (!q || [c.barangay, c.owner, c.evidence].some((v) => v.toLowerCase().includes(q))),
    );
  });
  protected readonly pageRows = computed(() => this.shown().slice(this.page() * 10, this.page() * 10 + 10));
  /** Filters that are not at their default (Unresolved is the default status), for the Filters button's badge. */
  protected readonly filtersOn = computed(() => (this.area() !== 'all' ? 1 : 0) + (this.status() !== 'unresolved' ? 1 : 0));
  protected clearFilters() {
    this.area.set('all');
    this.status.set('unresolved');
  }
  protected readonly tally = computed(() => {
    const n = (s: string) => this.checks().filter((c) => c.status === s).length;
    return { complete: n('complete'), open: n('open'), unknown: n('unknown') };
  });
  protected readonly unassigned = computed(() => this.checks().filter((c) => !c.owner).length);
  protected readonly byArea = computed(() =>
    CHECKS.map((a) => {
      const list = this.checks().filter((c) => c.domain === a.domain);
      const n = (s: string) => list.filter((c) => c.status === s).length;
      return { ...a, n: list.length, complete: n('complete'), open: n('open'), unknown: n('unknown') };
    }),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.epoch++);
    effect(() => {
      this.access.current();
      untracked(() => void this.load());
    });
    effect(() => {
      this.area();
      this.status();
      this.find();
      this.access.scopeFilter();
      untracked(() => this.page.set(0));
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
        this.error.set(e instanceof ApiError || e instanceof Error ? preparednessError(e) : 'Could not load the planning checks.');
    } finally {
      if (epoch === this.epoch) this.busy.set(false);
    }
  }

  protected pct(n: number) {
    const all = this.checks().length;
    return all ? (n / all) * 100 : 0;
  }
  protected tone(s: string) {
    return 'tone-' + (PREPAREDNESS_CHECK_TONE[s] ?? 'slate');
  }
  /** The barangay's planning checks: the edit view for those who may edit, else the profile. */
  protected link(c: CheckRow) {
    return [RISK_BASE, this.canEdit() ? 'edit' : 'profile', c.barangay_id];
  }
  protected open(c: CheckRow) {
    void this.router.navigate(this.link(c), { queryParams: { step: 3 } });
  }
}
