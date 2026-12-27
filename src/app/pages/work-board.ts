import { Component, TemplateRef, computed, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Icon, ROW_FILTER_CSS } from '../core/ui';
import { FilterPanel } from './filter-panel';
import { statusText } from '../core/status';
import {
  NO_WORK_FILTER,
  PHASES,
  WorkCard,
  WorkFilter,
  filterWork,
  kindCounts,
  kindOf,
  lanePhase,
  waitedFor,
  WAITING_FOR_RESIDENT,
} from '../core/work-items';

/**
 * My work queue › Waiting for action (owner, 27 Nov 2026): one filter row (search, Stage, Kind, Waiting, Sort, New
 * since my last visit) over the lanes, one lane per phase. Both builds use it: the server's queue in API builds, the
 * sample queues in local mode.
 */
@Component({
  selector: 'app-work-board',
  imports: [RouterLink, Icon, FilterPanel, NgTemplateOutlet],
  template: `
    <!-- Owner (17 Dec 2026, one row): the page can show this bar on its tabs row (barOutside + bar()); it stays
         bound to this board wherever it is drawn. -->
    <ng-template #bar>
    <div class="filters" [class.out]="barOutside()" role="group" aria-label="Filter my work">
      <label class="srch"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search my work" title="Search by name, reference or barangay" aria-label="Search my work" [value]="f().q" (input)="set({ q: $any($event.target).value })" /></label>
      <label class="fl">Stage
        <select (change)="set({ stage: $any($event.target).value })">
          <option value="" [selected]="!f().stage">All stages</option>
          @for (s of stages(); track s.key) { <option [value]="s.key" [selected]="f().stage === s.key">{{ s.label }} ({{ s.n }})</option> }
        </select>
      </label>
      <!-- Picker B (owner, 11 Dec 2026): search and Stage stay on the row; the other filters sit in the Filters panel. -->
      <app-filter-panel [active]="extrasOn()" [results]="shownCount()" [noun]="['record', 'records']" (clear)="clearExtras()">
        <label class="fl">Kind
          <select (change)="set({ kind: $any($event.target).value })">
            <option value="" [selected]="!f().kind">All kinds ({{ cards().length }})</option>
            @for (k of kinds(); track k.label) { <option [value]="k.label" [selected]="f().kind === k.label">{{ k.label }} ({{ k.n }})</option> }
          </select>
        </label>
        <label class="fl">Waiting
          <select (change)="set({ days: +$any($event.target).value })">
            <option value="0" [selected]="!f().days">Any time</option>
            <option value="1" [selected]="f().days === 1">Over 1 day</option>
            <option value="3" [selected]="f().days === 3">Over 3 days</option>
          </select>
        </label>
        <label class="fl">Sort
          <select (change)="set({ newest: $any($event.target).value === 'new' })">
            <option value="old" [selected]="!f().newest">Oldest first</option>
            <option value="new" [selected]="f().newest">Newest first</option>
          </select>
        </label>
        <label class="chk"><input type="checkbox" [checked]="f().fresh" (change)="set({ fresh: $any($event.target).checked })" />New since my last visit</label>
      </app-filter-panel>
    </div>
    </ng-template>
    @if (!barOutside()) { <ng-container [ngTemplateOutlet]="bar" /> }
    @if (cards().length && !shownCount()) {
      <p class="none" role="status">No work matches these filters. <button type="button" class="btn small" (click)="clear()">Clear filters</button></p>
    } @else {
      <div class="lanes">
        @for (lane of lanes(); track lane.key) {
          <section class="lane" [style.--edge]="lane.edge" [attr.aria-labelledby]="'wq-' + lane.key">
            <header><h3 [id]="'wq-' + lane.key">{{ lane.label }}</h3><span class="n">{{ lane.items.length }}</span></header>
            <!-- Owner (18 Dec 2026): an empty lane stays, with an icon in its own colour and a line, never a bare Nothing here. -->
            @if (!lane.items.length) {
              <div class="nil"><span class="ic"><app-icon name="inbox" [size]="22" /></span><strong>{{ lane.none }}</strong><span class="hint">{{ shownCount() < cards().length ? 'None match your search or filters.' : 'New records show here.' }}</span></div>
            }
            <ul>
              @for (item of shown(lane); track item.key) {
                <li class="card-item" [class.fresh]="isNew()(item)">
                  <div class="top"><span class="kind">{{ kind(item.kind).label }}</span><span class="age">{{ waited(item.since) }}</span>@if (isNew()(item)) { <span class="pill tone-gold">New</span> }</div>
                  <strong>{{ item.title }}</strong>
                  @if (item.ref || item.who) { <span class="ref">{{ item.ref }}@if (item.ref && item.who) { · }{{ item.who }}</span> }
                  <!-- An advisory is not about one barangay: with no place from the server, the line says only its status. -->
                  <span class="muted">@if (item.barangay || item.kind !== 'advisory_approval') {{{ item.barangay || 'No barangay supplied' }} · }{{ statusText(item.status) }}</span>
                  <div class="foot"><span class="next">{{ item.onResident ? onResident : item.canAct ? (item.action ? 'Next: ' + item.action : '') : 'View only' }}</span>
                    @if (item.to; as target) {
                      <a class="btn small" [routerLink]="target.commands" [queryParams]="target.query ?? null">{{ !item.canAct ? 'View record' : target.exact ? 'Open record' : 'Open section' }}<span class="sr-only">: {{ item.ref || item.title }}</span></a>
                    } @else { <span class="muted">Can't be opened here yet.</span> }
                  </div>
                </li>
              }
            </ul>
            @if (lane.items.length > few) { <button type="button" class="more" (click)="toggleLane(lane.key)">{{ opened()[lane.key] ? 'Show fewer' : 'Show all ' + lane.items.length }}</button> }
          </section>
        }
      </div>
    }
  `,
  styles: [
    ROW_FILTER_CSS,
    `.filters.out { flex-wrap: nowrap; } .filters.out > * { flex-shrink: 0; } .filters.out > .srch { flex-shrink: 1; } @media (max-width: 700px) { .filters.out { flex-wrap: wrap; } }`,
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}.none{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-2);margin:0;padding:var(--s-3);border-radius:var(--r-md);background:var(--white);border:1px solid var(--line)}.lanes{display:flex;flex-wrap:wrap;gap:var(--s-3);align-items:stretch}.lane{--edge:var(--line);flex:1 1 min(100%,220px);min-width:0;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--white);box-shadow:inset 0 3px 0 var(--edge),var(--shadow-sm)}.lane header{display:flex;align-items:center;gap:var(--s-2);padding:var(--s-3)}.lane h3{margin:0;font-size:var(--fs-md);font-weight:600}.lane .n{margin-left:auto;padding:0 var(--s-2);border-radius:var(--r-pill);background:var(--slate-50);color:var(--slate);font-size:var(--fs-xs)}.nil{flex:1 1 auto;justify-content:center;display:flex;flex-direction:column;align-items:center;gap:var(--s-2);padding:var(--s-3) var(--s-3) var(--s-4);text-align:center}.nil .ic{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--slate-50);color:var(--edge)}.nil strong{font-size:var(--fs-sm);font-weight:600}.nil .hint{font-size:var(--fs-xs);color:var(--muted)}.lane ul{list-style:none;margin:0;padding:0 var(--s-2) var(--s-2);display:flex;flex-direction:column;gap:var(--s-2)}/* Ella (27 Dec 2026): the lanes are one height and a long one scrolls inside, so no blank is left under the short ones. */.nil~ul{display:none}@media(min-width:701px){.lane ul{flex:1 1 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));align-content:start}.lane ul:has(>li:nth-child(3)){flex:1 1 0px;min-height:24rem;overflow-y:auto}}.card-item{display:flex;flex-direction:column;gap:var(--s-1);padding:var(--s-3);border:1px solid var(--line);border-radius:var(--r-md);background:var(--white)}.card-item.fresh{background:var(--brand-wash)}.top{display:flex;align-items:center;gap:var(--s-2);font-size:var(--fs-xs)}.kind{font-weight:500;color:var(--brand-700)}.age{color:var(--muted)}.top .pill{margin-left:auto}.ref{font-size:var(--fs-sm)}.foot{display:flex;align-items:center;justify-content:space-between;gap:var(--s-2);margin-top:var(--s-1);flex-wrap:wrap}.next{font-size:var(--fs-xs);color:var(--muted)}.more{border:0;background:none;color:var(--brand-700);font:inherit;font-weight:500;padding:var(--s-2) var(--s-3) var(--s-3);text-align:left;cursor:pointer}p,span,strong{overflow-wrap:anywhere}`,
  ],
})
export class WorkBoard {
  protected readonly statusText = statusText;
  protected readonly onResident = WAITING_FOR_RESIDENT;
  /** The page draws the filter bar itself, on its tabs row (`bar`). */
  readonly barOutside = input(false);
  /** The filter bar, for a page that draws it on its own row. */
  readonly bar = viewChild.required<TemplateRef<unknown>>('bar');
  /** Every record waiting, before the filters. */
  readonly cards = input<readonly WorkCard[]>([]);
  /** Marks a record New on its card (new since the person looked, on this page). */
  readonly isNew = input<(c: WorkCard) => boolean>(() => false);
  /** The records there at the person's last visit; null when this is the first. */
  readonly lastVisit = input<ReadonlySet<string> | null>(null);

  protected readonly f = signal<WorkFilter>(NO_WORK_FILTER);
  protected set(change: Partial<WorkFilter>) {
    this.f.update((f) => ({ ...f, ...change }));
  }
  protected clear() {
    this.f.set(NO_WORK_FILTER);
  }
  /** The filters in the Filters panel that are on (Kind, Waiting, Sort, New since my last visit). */
  protected readonly extrasOn = computed(() => {
    const f = this.f();
    return [f.kind, f.days, f.newest, f.fresh].filter(Boolean).length;
  });
  protected clearExtras() {
    this.set({ kind: '', days: 0, newest: false, fresh: false });
  }
  /** New since my last visit: not there then (everything, on a first visit), or marked New since. */
  private readonly fresh = (c: WorkCard) => {
    const before = this.lastVisit();
    return !before || !before.has(c.key) || this.isNew()(c);
  };
  private readonly rows = computed(() => filterWork(this.cards(), this.f(), this.fresh));
  protected readonly shownCount = computed(() => this.rows().length);
  protected readonly kinds = computed(() => kindCounts(this.cards()));
  /** The stages with how many records each has; Other only when something is in it. */
  protected readonly stages = computed(() =>
    PHASES.map((p) => ({ ...p, n: this.cards().filter((c) => lanePhase(c) === p.key).length })).filter((p) => p.key !== 'other' || p.n),
  );
  /** The records divided by phase: the next action decides the lane. A chosen stage shows only its lane. */
  readonly lanes = computed(() => {
    const rows = this.rows();
    const stage = this.f().stage;
    return PHASES.map((p) => ({ ...p, items: rows.filter((i) => lanePhase(i) === p.key) })).filter((l) =>
      stage ? l.key === stage : l.key !== 'other' || l.items.length,
    );
  });
  /** Cards a lane shows before "Show all". */
  protected readonly few = 5;
  protected readonly opened = signal<Record<string, boolean>>({});
  protected shown(lane: { key: string; items: WorkCard[] }) {
    return this.opened()[lane.key] ? lane.items : lane.items.slice(0, this.few);
  }
  protected toggleLane(key: string) {
    this.opened.update((o) => ({ ...o, [key]: !o[key] }));
  }
  protected readonly kind = kindOf;
  protected readonly waited = (iso: string | null) => waitedFor(iso);
}
