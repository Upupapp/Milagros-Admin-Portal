import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiError, noSuchRecord } from '../../core/api-client';
import { CasualtyListKept, DisastersApi, EvacueeRecord, EvacueeTotals } from '../../core/disasters-api';
import { optionLabel } from '../../core/display-text';
import { canImportSakuna } from '../../core/imports-api';
import { keepSearch } from '../../core/list-search';
import { tabByKey } from '../../core/nav';
import { RemoteList } from '../../core/remote-list';
import { Icon } from '../../core/ui';
import { BOARD_STYLES, BoardTabs } from '../board/board-kit';
import { NotHere } from '../not-here';
import { BannerFigure, PageFrame } from '../page-frame';
import { BASE, day, disasterViews, wholeMunicipality, shown } from './disasters';
import { CursorPager, ListState } from './live-bits';
import { personName } from '../../core/names';

const SECTOR_FIGS: { key: keyof EvacueeTotals['sectors']; label: string }[] = [
  { key: 'pwd', label: 'PWD' },
  { key: 'solo_parents', label: 'Solo parents' },
  { key: 'four_ps', label: '4Ps' },
  { key: 'pregnant', label: 'Pregnant' },
  { key: 'lactating', label: 'Lactating' },
  { key: 'seniors', label: 'Senior citizens' },
];
/** A centre as staff read it; "" is a row with no centre named. */
const centreName = (c: string) => c || 'No center named';
/** The short tags of one person: PWD · Solo parent · 4Ps · Pregnant · Lactating. */
const notesOf = (r: EvacueeRecord) =>
  [r.pwd && 'PWD', r.solo_parent && 'Solo parent', r.four_ps && '4Ps', r.pregnant && 'Pregnant', r.lactating && 'Lactating'].filter(
    (t): t is string => !!t,
  );

/**
 * Sakuna history imports (Kim, 20 Nov 2026): the past evacuee lists imported for a disaster from the Pre-Disaster
 * Profile form (`/sakuna/disasters/:id/evacuee-lists`), read only. Figures and the by-centre table cover the whole
 * disaster; the list below narrows by centre and name. Never mixed with the live centre check-ins.
 */
@Component({
  selector: 'app-disaster-evacuee-lists',
  imports: [PageFrame, BoardTabs, Icon, ListState, CursorPager, RouterLink, NotHere],
  template: `
    @if (missing()) {
      <app-not-here what="disaster" why="There is no disaster record at this link." [to]="base" label="Back to disasters" />
    } @else {
    <app-page-frame [tab]="tab" active="disasters" title="Evacuee lists" [board]="true" [live]="true" icon="users" [figures]="figures()"
      [desc]="name() ? 'Lists from the Pre-Disaster Profile form for ' + name() + '.' : 'Lists from the Pre-Disaster Profile form.'" />
    <app-board-tabs label="Disaster views" [tabs]="views()" selected="evacuee-lists" />
    @if (denied()) {
      <p class="bempty" role="status">Past evacuee lists are shown to municipal staff who open Evacuee monitoring, Damage &amp; needs or Reports &amp; executive.</p>
    } @else if (totals(); as t) {
      @if (t.people) {
        <section class="bcard rise d1" aria-labelledby="ev-s-h">
          <div class="bhead"><div><h2 id="ev-s-h">On the lists</h2><p class="bnote">Seniors are 60 or older on the day the disaster started, by birthdate</p></div></div>
          <dl class="kvs six">
            <div><dt>Families</dt><dd>{{ shown(t.families) }}</dd></div><div><dt>People</dt><dd>{{ shown(t.people) }}</dd></div>
            @for (f of sectorFigs; track f.key) { <div><dt>{{ f.label }}</dt><dd>{{ shown(t.sectors[f.key]) }}</dd></div> }
          </dl>
        </section>
        <section class="bcard rise d2" aria-labelledby="ev-c-h">
          <div class="bhead"><h2 id="ev-c-h">By center</h2></div>
          <div class="scroll-x" tabindex="0" aria-label="Evacuees on record by center; scroll sideways if needed"><table><caption class="sr-only">By center</caption>
            <thead><tr><th scope="col">Center</th><th scope="col" class="num">Families</th><th scope="col" class="num">People</th></tr></thead>
            <tbody>@for (c of t.by_centre; track c.centre) { <tr><td>{{ centreName(c.centre) }}</td><td class="num">{{ shown(c.families) }}</td><td class="num">{{ shown(c.people) }}</td></tr> }</tbody>
          </table></div>
        </section>
        <section class="bcard rise d3" aria-labelledby="ev-l-h" [attr.aria-busy]="list.loading()">
          <h2 id="ev-l-h">People on the lists</h2>
          <div class="bhead">
            <label class="bsearch"><app-icon name="search" [size]="16" /><span class="sr-only">Search names</span>
              <input type="search" [value]="typed()" (input)="type($any($event.target).value)" placeholder="Search names" /></label>
            <label class="pick">Center<select id="ev-centre" (change)="pickCentre($any($event.target).value)">
              <option value="all" [selected]="centre() === null">All centers</option>
              @for (c of t.by_centre; track c.centre; let i = $index) { <option [value]="i" [selected]="centre() === c.centre">{{ centreName(c.centre) }}</option> }
            </select></label>
            <app-cursor-pager [page]="list.pageNo()" [hasNext]="list.hasNext()" [size]="list.size" [busy]="list.loading()" label="Pages of people" (prev)="list.prev()" (next)="list.next()" />
          </div>
          <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="list.items().length" what="people" empty="No one on the lists matches." (retry)="list.retry()" />
          @if (list.items().length) {
            <!-- FI-57 (24 Dec 2026): below 60rem each person is a short card (styles.css, table.as-cards.wide). -->
            <div class="scroll-x" tabindex="0" aria-label="People on the imported evacuee lists; scroll sideways if needed"><table class="as-cards wide"><caption class="sr-only">People on the lists</caption>
              <thead><tr><th scope="col">Name</th><th scope="col">Relationship</th><th scope="col">Date of birth</th><th scope="col">Sex</th><th scope="col">Center</th><th scope="col">Notes</th><th scope="col">In the registry</th></tr></thead>
              <tbody>@for (r of list.items(); track r.id) {
                <tr [class.head]="r.is_head">
                  <td>{{ nameOf(r) }} @if (r.is_head) { <span class="tag tone-blue">Head</span> }</td>
                  <td data-label="Relationship">{{ r.relationship ?? 'Not recorded' }}</td><td data-label="Date of birth">{{ r.birthdate ? day(r.birthdate) : 'Not recorded' }}</td><td data-label="Sex">{{ opt(r.sex) || 'Not recorded' }}</td><td data-label="Center">{{ centreName(r.centre) }}</td>
                  <td data-label="Notes">@for (n of notesOf(r); track n) { <span class="tag tone-slate">{{ n }}</span> } @empty { – }</td>
                  <td data-label="In the registry">{{ r.person_link ? 'Yes' : '–' }}</td>
                </tr>
              }</tbody>
            </table></div>
          }
        </section>
      } @else {
        <div class="bempty" role="status"><p>No evacuee list has been imported for this disaster yet.</p>
          @if (canImport()) { <a routerLink="/sakuna/imports/new" [queryParams]="{ kind: 'evacuees', event: id() }">Import an evacuee list</a> }</div>
      }
    } @else {
      <app-list-state [loading]="list.loading()" [error]="list.error()" [count]="0" what="evacuee lists" empty="" (retry)="list.retry()" />
    }
    }
  `,
  styles:
    BOARD_STYLES +
    `
    .bempty p { margin: 0 0 var(--s-1); }
    .kvs.six { grid-template-columns: repeat(auto-fill, minmax(min(100%, 140px), 1fr)); }
    .kvs.six dd { font-size: var(--fs-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
    .pick { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--muted); }
    .pick select { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); font: inherit; color: var(--ink); max-width: 16rem; }
    table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
    th, td { text-align: left; padding: var(--s-2); border-bottom: 1px solid var(--line); white-space: nowrap; }
    /* FI-57: as cards, the fields sit close together and only the cards are ruled apart. */
    @media (max-width: 960px) { table.wide td { padding: 0 var(--s-1); border-bottom: 0; white-space: normal; } }
    th { font-size: var(--fs-xs); color: var(--muted); font-weight: 600; }
    td.num, th.num { font-variant-numeric: tabular-nums; }
    tr.head td:first-child { font-weight: 600; }
    td .tag { margin-left: var(--s-1); } td .tag:first-child { margin-left: 0; }
  `,
})
export class DisasterEvacueeListsPage {
  private readonly access = inject(AccessService);
  private readonly api = inject(DisastersApi);
  protected readonly tab = tabByKey('sakuna')!;
  protected readonly sectorFigs = SECTOR_FIGS;
  protected readonly shown = shown;
  protected readonly day = day;
  protected readonly opt = optionLabel;
  protected readonly centreName = centreName;
  protected readonly notesOf = notesOf;
  /** "Juan P. Dela Cruz Jr." from the parts on the list; the name as imported when it has none. */
  protected readonly nameOf = personName;
  protected readonly id = signal('');
  /** The disaster's name, so the page says whose lists these are (test matrix A3). */
  protected readonly name = signal('');
  protected readonly totals = signal<EvacueeTotals | null>(null);
  protected readonly denied = signal(false);
  /** N4: the address leads to no disaster: a panel with the way back to the list. */
  protected readonly missing = signal(false);
  protected readonly base = BASE;
  protected readonly centre = signal<string | null>(null);
  protected readonly typed = signal('');
  private readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly canImport = computed(() => canImportSakuna(this.access.current()));
  private readonly casualtyList = inject(CasualtyListKept);
  protected readonly views = computed(() =>
    disasterViews(
      this.id(),
      (slug) => canOpenSub(this.access.current(), 'sakuna', slug),
      null,
      undefined,
      wholeMunicipality(this.access.current()),
      this.casualtyList.here(),
    ),
  );
  protected readonly figures = computed<BannerFigure[]>(() => {
    const t = this.totals();
    if (!t || !t.people) return [];
    return [
      { value: shown(t.families), label: t.families === 1 ? 'family' : 'families' },
      { value: shown(t.people), label: 'people' },
      { value: shown(t.by_centre.length), label: t.by_centre.length === 1 ? 'center' : 'centers' },
    ];
  });

  protected readonly list = new RemoteList<EvacueeRecord>(async (cursor) => {
    try {
      const r = await this.api.evacueeRecords(this.id(), {
        centre: this.centre() ?? undefined,
        q: this.query() || undefined,
        cursor,
        limit: 50,
      });
      this.totals.set(r.totals);
      return { items: r.items, next_cursor: r.next_cursor };
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        this.denied.set(true);
        return { items: [], next_cursor: null };
      }
      if (noSuchRecord(e)) {
        this.missing.set(true);
        return { items: [], next_cursor: null };
      }
      throw e;
    }
  }, 50);

  constructor() {
    const destroy = inject(DestroyRef),
      route = inject(ActivatedRoute);
    destroy.onDestroy(() => clearTimeout(this.timer));
    // Edge matrix O7 (25 Dec 2026): the center stays in the address, on reload and on Back (`?center=` alone: no center
    // named). The search is a person's name: Back brings it back from memory, and an older link's works once.
    this.find(route.snapshot.queryParamMap.get('q') ?? '');
    keepSearch(
      'evacuee-lists:' + (route.snapshot.paramMap.get('id') ?? ''),
      () => this.query(),
      (words) => {
        this.find(words);
        if (this.id()) void this.list.reload();
      },
    );
    let opened = false;
    route.paramMap.pipe(takeUntilDestroyed(destroy)).subscribe((p) => {
      this.id.set(p.get('id') ?? '');
      this.name.set('');
      const id = this.id();
      if (id)
        void Promise.resolve()
          .then(() => this.api.get(id))
          .then(
            (it) => this.id() === id && this.name.set(it.disaster.name),
            () => {},
          );
      this.totals.set(null);
      this.denied.set(false);
      this.missing.set(false);
      this.centre.set(route.snapshot.queryParamMap.get('center'));
      // Another disaster's lists start with no search.
      if (opened) this.find('');
      opened = true;
      if (this.id()) void this.list.reload();
    });
    keepInAddress(
      () => ({ center: this.centre(), q: null }),
      (q) => {
        this.centre.set(q.get('center'));
        this.find(q.get('q') ?? '');
        void this.list.reload();
      },
    );
  }
  private find(words: string) {
    clearTimeout(this.timer);
    this.typed.set(words);
    this.query.set(words.trim());
  }
  protected type(v: string) {
    this.typed.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.query() !== v.trim()) {
        this.query.set(v.trim());
        void this.list.reload();
      }
    }, 300);
  }
  protected pickCentre(v: string) {
    this.centre.set(v === 'all' ? null : (this.totals()?.by_centre[Number(v)]?.centre ?? null));
    void this.list.reload();
  }
}
