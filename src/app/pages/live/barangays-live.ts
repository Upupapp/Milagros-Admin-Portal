import { Component, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BarangayFacts, BarangayFactsList, HallCard, HallFacts, allPages, hallCard } from '../../core/barangay-facts';
import { barangayName } from '../../core/barangays';
import { CentreProfilesApi, ManagedCentre } from '../../core/centre-profiles-api';
import { shownFrom } from '../../core/dates';
import { num } from '../../core/money';
import { tabByKey } from '../../core/nav';
import { plural } from '../../core/overview';
import { phoneHas } from '../../core/phone';
import { toneOf } from '../../core/status';
import { nameHas, textHas } from '../../core/text-match';
import { Icon } from '../../core/ui';
import { BOARD_STYLES } from '../board/board-kit';
import { TABLE_STYLES, TableFoot, TableSearch } from '../board/table-tools';
import { DialogKeys } from '../dialog';
import { KpiCard } from '../kpi-card';
import { PageFrame } from '../page-frame';
import { AsOf, ListState } from './live-bits';

const HERE = '/settings/barangays';
const ROWS = 10;
/** How many staff members a barangay's panel names; the rest is one press away. */
const NAMES = 5;
type Show = 'all' | 'nobody' | 'no-staff' | 'no-contact';
type Sort = 'name' | 'people' | 'most' | 'fewest';
const SHOW: Record<Show, string> = {
  all: 'All barangays',
  nobody: 'Nobody registered',
  'no-staff': 'No staff of its own',
  'no-contact': 'Nobody to call yet',
};
const SORT: Record<Sort, string> = { name: 'A to Z', people: 'Most people', most: 'Most registered', fewest: 'Fewest registered' };

/** A list read beside the page's own: it can be on its way, there, or not readable, without taking the page with it. */
interface Part<T> {
  state: 'idle' | 'reading' | 'ready' | 'failed';
  rows: T[];
}
const unread = <T>(): Part<T> => ({ state: 'idle', rows: [] });
interface StaffAccount {
  id: string;
  person_id: string;
  name: string;
  role: string;
  scope: 'lgu' | string[];
  disabled_at: string | null;
}

/** A number the server sent, or null: what it doesn't send is never shown as 0. */
const sent = (v: number | null | undefined) => (typeof v === 'number' ? v : null);
/** A barangay as the list shows it: its numbers, each known or null, and its hall. */
interface Row extends BarangayFacts {
  has: number | null;
  staff: number | null;
  centers: number | null;
  hall: HallCard | null;
}

/**
 * System settings › Barangays (API mode): who to call in each of the barangays, how many people are registered there and
 * whether it has staff of its own (a page of its own since 26 Dec 2026; on the shared board a pressed barangay opened a
 * card with its code and nothing else).
 *
 * The figures are `GET /staff/settings/barangays`; the halls are what residents see in the app (`GET /directory`). A
 * pressed barangay opens a panel with its staff and its evacuation centers by name, for who may open those pages; every
 * link leads to the page where the thing is looked after. What nobody has added yet says so, and who can add it.
 */
@Component({
  selector: 'app-live-barangays',
  imports: [AsOf, DialogKeys, Icon, KpiCard, ListState, PageFrame, RouterLink, TableFoot, TableSearch],
  template: `
    <app-page-frame [tab]="tab" active="barangays" title="Barangays" desc="Who to call in each barangay, how many people are registered there, and whether it has staff of its own." [live]="true" />
    @if (note()) { <div class="did-note info" role="status">{{ note() }}</div> }
    @if (rows().length && error()) { <p class="note bad" role="alert">{{ error() + from() }}</p> }
    @if (rows().length) {
      <section class="kpirow" aria-label="Key figures">
        @for (k of cards(); track k.label) {
          <app-kpi-card [label]="k.label" [icon]="k.icon" [tone]="k.tone" [value]="k.value" [say]="k.say" [note]="k.note" [chart]="false" [side]="!!k.side.length" [link]="k.link" [query]="k.query" [linkWords]="k.link ? k.goes : ''">
            <span kpiSide class="kb"><span class="kh">{{ k.head }}</span>@for (x of k.side; track x.name) { <span class="kr"><span class="kl" [title]="x.name">{{ x.name }}</span><b>{{ x.n }}</b></span> }</span>
          </app-kpi-card>
        }
      </section>
    }
    <section class="bcard tcard" aria-labelledby="bg-h" [attr.aria-busy]="reading()">
      <h2 id="bg-h" class="sr-only">Barangays</h2>
      @if (rows().length) {
        <div class="ttools">
          <app-table-search label="Search barangays" placeholder="Search a barangay, a name or a number" [value]="find()" (valueChange)="find.set($event); page.set(0)" />
          <label class="vfield tsort"><span>Show</span><select aria-label="Show" (change)="show.set($any($event.target).value); page.set(0)">@for (o of showOptions(); track o.key) { <option [value]="o.key" [selected]="o.key === show()">{{ o.text }}</option> }</select></label>
          <label class="vfield tsort"><span>Sort</span><select aria-label="Sort" (change)="sort.set($any($event.target).value); page.set(0)">@for (o of sortOptions; track o.key) { <option [value]="o.key" [selected]="o.key === sort()">{{ o.text }}</option> }</select></label>
          <app-as-of [at]="readAt()" [busy]="reading()" label="Refresh the barangays" (again)="load()" />
        </div>
        @if (halls().state === 'failed') { <p class="lone" role="alert">{{ hallsFailed() }} <button type="button" class="btn small" (click)="readHalls()">Try again</button></p> }
        @else if (noContacts()) { <p class="lone">No punong barangay or hall number is on record yet for any barangay. @if (may().keepsHalls) {<a routerLink="/directory/barangay-halls">Add them in Directory</a>} @else { {{ askForHalls }} }</p> }
      }
      <app-list-state [loading]="reading()" [error]="rows().length ? '' : error()" [count]="shown().length" what="the barangays" [empty]="rows().length ? 'No barangay matches this.' : 'No barangays.'" [icon]="rows().length ? 'search' : 'inbox'" (retry)="load()" />
      @if (rows().length && !shown().length) { <button type="button" class="btn small all" (click)="showAll()">Show all {{ rows().length }}</button> }
      @if (shown().length) {
        <div class="scroll-x"><table class="blist tlist as-cards wide">
          <caption class="sr-only">Each barangay: who to call, how many people are registered, and its staff</caption>
          <thead><tr><th>Barangay</th><th>Who to call</th><th>Registered residents</th><th>Staff of its own</th>@if (countsCenters()) { <th>Evacuation centers</th> }<th class="tgo"><span class="sr-only">Open</span></th></tr></thead>
          <tbody>
            @for (b of pageRows(); track b.id) {
              <tr class="go" [class.on]="b.id === picked()?.id" (click)="openRow(b, $any($event.currentTarget))">
                <td data-label="Barangay"><button type="button" class="rowpick" aria-haspopup="dialog" (click)="open(b); $event.stopPropagation()"><span class="t">{{ b.name }}</span>@if (b.alt_name) { <span class="s">Also called {{ b.alt_name }}</span> }</button></td>
                <td data-label="Who to call">
                  @if (b.hall; as h) {
                    @if (h.captain || h.contact) {
                      <span class="call">@if (h.captain) { <span class="t">{{ h.captain }}</span> }@if (h.call) { <a [href]="h.call" (click)="$event.stopPropagation()">{{ h.contact }}</a> } @else if (h.contact) { <span>{{ h.contact }}</span> }</span>
                    } @else { <span class="bnote">Not on record yet</span> }
                  } @else { <span class="bnote">{{ noHall() }}</span> }
                </td>
                <td data-label="Registered">@if (b.has !== null) { <span class="tfrac">{{ n(b.has) }}@if (b.population_2020) {<small> of {{ n(b.population_2020) }}<span class="ppl"> people</span></small>}</span> } @else { <span class="bnote">Not known</span> }</td>
                <td data-label="Own staff">@if (b.staff) { <span class="tfrac">{{ n(b.staff) }}</span> } @else { <span class="bnote">{{ b.staff === null ? 'Not known' : 'None' }}</span> }</td>
                @if (countsCenters()) { <td data-label="Centers">@if (b.centers) { <span class="tfrac">{{ n(b.centers) }}</span> } @else { <span class="bnote">{{ b.centers === null ? 'Not known' : 'None' }}</span> }</td> }
                <td class="tgo"><span aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></td>
              </tr>
            }
          </tbody>
        </table></div>
        <app-table-foot [total]="shown().length" [size]="size" label="Pages of barangays" [(page)]="page" />
      }
    </section>

    @if (picked(); as b) {
      <div class="scrim" (click)="shut()"></div>
      <aside class="panel" role="dialog" aria-modal="true" aria-labelledby="bg-t" appDialog (dismiss)="shut()">
        <div class="top">
          <div><h2 id="bg-t">{{ full(b.name) }}</h2><p>{{ about(b) }}</p></div>
          <button type="button" class="x" aria-label="Close" (click)="shut()"><app-icon name="x" [size]="16" /></button>
        </div>
        <section aria-labelledby="bg-hall">
          <h3 id="bg-hall">Who to call</h3>
          @if (hall(); as h) {
            @if (h.known.length) {
              <dl>@for (f of h.known; track f.label) { <div><dt>{{ f.label }}</dt><dd>@if (f.call) { <a [href]="f.call">{{ f.value }}</a> } @else { {{ f.value }} }</dd></div> }</dl>
            }
            @if (h.missing) { <p>Not on record yet: {{ h.missing }}.@if (!may().keepsHalls) { {{ askForHalls }} }</p> }
          } @else if (halls().state === 'failed') {
            <p>Who to call couldn’t be read.</p>
            <button type="button" class="btn small" (click)="readHalls()">Try again</button>
          } @else { <p>{{ halls().state === 'ready' ? 'Its hall isn’t shown in the app, so nothing is listed here.' : 'Reading who to call…' }}</p> }
          @if (may().halls && halls().state !== 'failed') { <a class="btn small" routerLink="/directory/barangay-halls" [queryParams]="{ id: b.name }">{{ hallLink() }}</a> }
        </section>
        <section aria-labelledby="bg-res">
          <h3 id="bg-res">Registered residents</h3>
          <p>@if (b.residents) { <b>{{ n(b.residents) }}</b>@if (b.population_2020) { of {{ n(b.population_2020) }} people}. {{ inApp(b) }} } @else { {{ b.residents === 0 ? 'Nobody is registered here yet.' : 'How many isn’t known right now.' }} }</p>
          @if (b.residents && may().registry) { <a class="btn small" routerLink="/residents/resident-registry" [queryParams]="{ barangay: b.name }">See them in the registry</a> }
        </section>
        <section aria-labelledby="bg-staff">
          <h3 id="bg-staff">Staff of its own</h3>
          @if (may().staff) {
            @if (itsStaff(); as s) {
              @if (s.names.length) { <ul>@for (u of s.names; track u.id) { <li><a routerLink="/access/admin-users" [queryParams]="{ person: u.person_id }">{{ u.name }}</a><span>{{ u.role }}</span></li> }</ul> }
              @if (s.off) { <p>{{ s.off }}</p> }
            } @else if (staff().state === 'failed') {
              <p>Their names couldn’t be read.</p>
              <button type="button" class="btn small" (click)="readStaff()">Try again</button>
            } @else { <p role="status">Reading their names…</p> }
          }
          <p>{{ staffText() }}</p>
          @if (may().staff && ownStaff() > 1) { <a class="btn small" routerLink="/access/admin-users" [queryParams]="{ barangay: b.name }">See them in Admin users</a> }
        </section>
        @if (may().centers || may().risk || b.evacuation_centers !== undefined) {
          <section aria-labelledby="bg-ec">
            <h3 id="bg-ec">Evacuation centers</h3>
            @if (may().centers) {
              @if (itsCenters(); as cs) {
                @if (cs.length) { <ul>@for (c of cs; track c.id) { <li><a [routerLink]="['/sakuna/evacuation-centres/profile', c.id]">{{ c.name }}</a><span>@if (c.room) { Room for {{ n(c.room) }} }<span [class]="'pill tone-' + c.tone">{{ c.status }}</span></span></li> }</ul> } @else { <p>None on record yet.</p> }
              } @else if (centers().state === 'failed') {
                <p>Its centers couldn’t be read.</p>
                <button type="button" class="btn small" (click)="readCenters()">Try again</button>
              } @else { <p role="status">Reading its centers…</p> }
            } @else if (b.evacuation_centers !== undefined) { <p>{{ b.evacuation_centers ? n(b.evacuation_centers) + ' on record.' : 'None on record yet.' }}</p> }
            @if (ownCenters() || may().addsCenters || may().risk) {
              <div class="btns">
                @if (ownCenters()) { <a class="btn small" routerLink="/sakuna/evacuation-centres" [queryParams]="{ barangays: b.name }">See how full they are</a> }
                @else if (itsCenters() && may().addsCenters) { <a class="btn small" routerLink="/sakuna/centre-profiles/profile/new">Add a center</a> }
                @if (may().risk) { <a class="btn small" [routerLink]="['/sakuna/barangay-preparedness/risk', b.id]">Its risk profile</a> }
              </div>
            }
          </section>
        }
      </aside>
    }
  `,
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    :host { gap: var(--s-3); }
    app-as-of { margin-left: auto; }
    .kb { display: flex; flex-direction: column; gap: var(--s-0); font-size: var(--fs-2xs); color: var(--muted); }
    .kh { color: var(--slate); }
    .kr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1); }
    /* A long name (Poblacion West) goes on in a second line, so it can be told from its neighbour. */
    .kl { overflow-wrap: anywhere; line-height: 1.2; }
    .kr b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; }
    /* Four narrow cards have no room for the three names beside the figure: the figure stands alone there. */
    @media (max-width: 1279px) { .kpirow > app-kpi-card { container: kpi / inline-size; } .kb { display: none; } }
    .lone { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-2); margin: 0; padding: var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); font-size: var(--fs-sm); color: var(--slate); }
    .lone a, .call a, .panel dd a, .panel li a { color: var(--brand-700); }
    .all { align-self: center; margin: 0 0 var(--s-4); }
    /* One line a barangay, so the most of them are in sight: the name, then its captain with the number beside it. */
    .blist .rowpick, .call { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); min-width: 0; overflow-wrap: anywhere; }
    .call { justify-content: center; }
    .call .t { font-size: var(--fs-sm); }
    @media (min-width: 961px) { .tlist td { padding-block: var(--s-2); } }
    .tlist td.tgo span { width: var(--s-6); height: var(--s-6); visibility: visible; color: var(--muted); }
    @media (max-width: 960px) {
      .tlist tbody tr { position: relative; }
      .tlist td.tgo { position: absolute; top: var(--s-2); right: var(--s-4); display: block; }
      .call { justify-content: flex-end; }
    }
    /* On a phone three lines: the name, who to call, and the figures side by side. */
    @media (max-width: 639px) {
      .blist.tlist tbody tr { flex-flow: row wrap; gap: var(--s-1) var(--s-4); }
      .blist.tlist td { flex: none; gap: var(--s-1); }
      .blist.tlist td:nth-child(-n + 2) { flex: 1 0 100%; justify-content: flex-start; }
      /* A captain or a number says itself what it is; "Not on record yet" doesn't. */
      .blist.tlist td:nth-child(2)::before { margin-right: 0; }
      .blist.tlist td:nth-child(2):has(.call)::before { content: none; }
      .ppl { display: none; }
    }
    .scrim { position: fixed; inset: 0; z-index: 40; background: var(--brand-veil); }
    .panel { position: fixed; z-index: 41; top: 0; right: 0; bottom: 0; box-sizing: border-box; width: min(27.5rem, 100%); overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--s-4); padding: var(--s-5); background: var(--white); box-shadow: var(--shadow-lift); font-size: var(--fs-sm); color: var(--slate); }
    .panel > * { flex-shrink: 0; }
    .panel p { margin: 0; }
    .panel b { font-weight: 500; color: var(--ink); }
    .top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-3); }
    .top h2 { margin: 0; font-size: var(--fs-xl); font-weight: 600; color: var(--ink); }
    .x { flex: none; display: grid; place-items: center; width: var(--ctl); height: var(--ctl); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); cursor: pointer; }
    .panel section { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-2); padding-top: var(--s-4); border-top: 1px solid var(--line); }
    .panel h3 { margin: 0; font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    .panel dl, .panel ul { align-self: stretch; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--s-1); }
    .panel dl > div, .panel li { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3); }
    .panel dt { flex: none; }
    .panel dd { margin: 0; color: var(--ink); text-align: right; overflow-wrap: anywhere; }
    .panel li > span { display: inline-flex; align-items: center; gap: var(--s-2); text-align: right; }
    .btns { display: flex; flex-wrap: wrap; gap: var(--s-2); }
  `,
})
export class LiveBarangays {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly centersApi = inject(CentreProfilesApi);
  protected readonly tab = tabByKey('settings')!;
  protected readonly size = ROWS;
  protected readonly n = num;
  protected readonly full = barangayName;
  protected readonly askForHalls = 'Ask the Super Admin to have it added in Directory.';
  protected readonly sortOptions = (Object.keys(SORT) as Sort[]).map((key) => ({ key, text: SORT[key] }));

  // ---------------------------------------------------------------- what was read
  private readonly list = signal<BarangayFactsList | null>(null);
  protected readonly readAt = signal('');
  protected readonly reading = signal(false);
  protected readonly error = signal('');
  protected readonly from = computed(() => shownFrom(this.readAt()));
  protected readonly note = signal('');
  protected readonly halls = signal(unread<HallFacts>());
  protected readonly staff = signal(unread<StaffAccount>());
  protected readonly centers = signal(unread<ManagedCentre>());
  protected readonly rows = computed(() => this.list()?.items ?? []);

  /** What this person may open: a link is there only when its page opens for them. */
  protected readonly may = computed(() => {
    const p = this.access.current();
    const halls = canOpenSub(p, 'directory', 'barangay-halls');
    const centers = canOpenSub(p, 'sakuna', 'centre-profiles');
    return {
      halls,
      keepsHalls: halls && can(p, 'directory', 'Barangay halls', 'Edit'),
      registry: canOpenSub(p, 'residents', 'resident-registry'),
      staff: canOpenSub(p, 'access', 'admin-users'),
      centers,
      // The rule of "Add center" on Evacuation centers itself.
      addsCenters:
        centers &&
        !this.access.viewingAs() &&
        ['View', 'Edit centre profiles', 'View centre private'].every((a) => can(p, 'sakuna', 'Centre profiles', a)),
      risk: canOpenSub(p, 'sakuna', 'barangay-preparedness'),
    };
  });

  // ---------------------------------------------------------------- the list
  protected readonly find = signal('');
  protected readonly show = signal<Show>('all');
  protected readonly sort = signal<Sort>('name');
  protected readonly page = signal(0);
  private readonly hallOf = computed(() => new Map(this.halls().rows.map((h) => [h.barangay.toLowerCase(), hallCard(h)])));
  private readonly view = computed<Row[]>(() =>
    this.rows().map((b) => ({
      ...b,
      has: sent(b.residents),
      staff: sent(b.scoped_staff),
      centers: sent(b.evacuation_centers),
      hall: this.hallOf().get(b.name.toLowerCase()) ?? null,
    })),
  );
  /** Whether a barangay belongs to a choice of "Show". Without the halls, nobody can say who can't be called. */
  private belongs(b: Row, show: Show): boolean {
    if (show === 'nobody') return b.has === 0;
    if (show === 'no-staff') return b.staff === 0;
    if (show === 'no-contact') return !this.halls().rows.length || !(b.hall?.captain || b.hall?.contact);
    return true;
  }
  protected readonly showOptions = computed(() =>
    (Object.keys(SHOW) as Show[])
      .filter((key) => key !== 'no-contact' || this.halls().rows.length || this.show() === key)
      .map((key) => ({ key, text: SHOW[key] + ' (' + this.view().filter((b) => this.belongs(b, key)).length + ')' })),
  );
  protected readonly shown = computed(() => {
    const byName = (a: BarangayFacts, b: BarangayFacts) => a.name.localeCompare(b.name);
    const people = (b: BarangayFacts) => b.population_2020 ?? 0;
    const order: Record<Sort, (a: BarangayFacts, b: BarangayFacts) => number> = {
      name: byName,
      people: (a, b) => people(b) - people(a),
      most: (a, b) => (b.residents ?? 0) - (a.residents ?? 0),
      // Of two with as few, the one with more people comes first: there is more to do.
      fewest: (a, b) => (a.residents ?? 0) - (b.residents ?? 0) || people(b) - people(a),
    };
    return this.view()
      .filter((b) => this.belongs(b, this.show()))
      .filter(
        (b) =>
          textHas([b.name, b.alt_name, b.hall?.captain, b.hall?.contact].filter(Boolean).join(' · '), this.find()) ||
          nameHas(b.hall?.captain, this.find()) ||
          phoneHas(b.hall?.contact, this.find()),
      )
      .sort((a, b) => order[this.sort()](a, b) || byName(a, b));
  });
  protected readonly pageRows = computed(() => {
    const last = Math.max(0, Math.ceil(this.shown().length / ROWS) - 1);
    const at = Math.min(this.page(), last);
    return this.shown().slice(at * ROWS, (at + 1) * ROWS);
  });
  protected readonly countsCenters = computed(() => this.rows().some((b) => b.evacuation_centers !== undefined));
  /** Every hall is there and none says whom to call: one line with the next step, above a column that says it row by row. */
  protected readonly noContacts = computed(() => this.view().every((b) => b.hall && !b.hall.captain && !b.hall.contact));
  /** In place of a hall that isn't in what was read. */
  protected readonly noHall = computed(
    () => ({ idle: 'Reading…', reading: 'Reading…', ready: 'Not shown in the app', failed: 'Couldn’t be read' })[this.halls().state],
  );
  protected readonly hallsFailed = computed(() =>
    this.halls().rows.length
      ? 'Who to call couldn’t be read again. The list shows what was read before.'
      : 'Who to call couldn’t be read. The rest of the list is complete.',
  );
  protected showAll() {
    this.find.set('');
    this.show.set('all');
    this.page.set(0);
  }

  // ---------------------------------------------------------------- the key figures
  protected readonly cards = computed(() => {
    const all = this.view();
    const top = (rows: Row[], of: (b: Row) => number) =>
      rows
        .filter((b) => of(b))
        .sort((a, b) => of(b) - of(a) || a.name.localeCompare(b.name))
        .slice(0, 3)
        .map((b) => ({ name: b.name, n: num(of(b)) }));
    const sum = (of: (b: Row) => number | null) => all.reduce((t, b) => t + (of(b) ?? 0), 0);
    const nobody = all.filter((b) => this.belongs(b, 'nobody'));
    const bare = all.filter((b) => this.belongs(b, 'no-staff'));
    const halls = all.filter((b) => b.hall);
    const mute = halls.length ? all.filter((b) => this.belongs(b, 'no-contact')) : [];
    const whole = this.wholeLgu();
    const have = all.filter((b) => b.centers);
    const filter = (show: Show, n: number) => ({ link: n ? HERE : null, query: { show }, goes: 'Show them' });
    return [
      {
        label: 'Registered residents',
        icon: 'users',
        tone: 'tone-brand-soft',
        value: num(sum((b) => b.has)),
        say: '',
        note: 'Of ' + num(sum((b) => b.population_2020)) + ' in the 2020 census',
        head: 'Most of them in',
        side: top(all, (b) => b.has ?? 0),
        link: this.may().registry ? '/residents/resident-registry' : null,
        query: null,
        goes: 'Open the registry',
      },
      {
        label: SHOW['no-staff'],
        icon: 'access',
        tone: 'tone-slate',
        value: num(bare.length),
        say: '',
        // Short, or the card's two lines cut the last words off beside its three names.
        note:
          whole === null ? 'Staff of the whole LGU serve them' : `${num(whole)} of the whole LGU ${whole === 1 ? 'serves' : 'serve'} them`,
        head: 'Have their own',
        side: top(all, (b) => b.staff ?? 0),
        ...filter('no-staff', bare.length),
      },
      {
        label: SHOW['no-contact'],
        icon: 'phone',
        tone: mute.length ? 'tone-gold' : 'tone-green',
        value: num(mute.length),
        say: halls.length ? '' : this.noHall(),
        note: 'No name, no number',
        head: 'On record',
        side: halls.length
          ? [
              { name: 'Punong barangay', n: num(halls.filter((b) => b.hall!.captain).length) },
              { name: 'Number', n: num(halls.filter((b) => b.hall!.contact).length) },
              { name: 'Address', n: num(halls.filter((b) => b.hall!.address).length) },
            ]
          : [],
        ...filter('no-contact', mute.length),
      },
      // A server that doesn't count the centers yet: the barangays nobody has registered in, in their place.
      this.countsCenters()
        ? {
            label: 'Evacuation centers',
            icon: 'building',
            tone: 'tone-brand-soft',
            value: num(sum((b) => b.centers)),
            say: '',
            note: 'In ' + have.length + ' of ' + all.length + ' barangays',
            head: 'Most of them in',
            side: top(have, (b) => b.centers ?? 0),
            link: this.may().centers ? '/sakuna/evacuation-centres' : null,
            query: null,
            goes: 'Open the evacuation centers',
          }
        : {
            label: SHOW.nobody,
            icon: 'user',
            tone: nobody.length ? 'tone-gold' : 'tone-green',
            value: num(nobody.length),
            say: '',
            note: 'Of ' + all.length + ' barangays',
            head: 'Most people live in',
            side: top(nobody, (b) => b.population_2020 ?? 0),
            ...filter('nobody', nobody.length),
          },
    ];
  });
  /** How many staff aren't limited to barangays: from the server, or counted when the staff accounts were read here. */
  private readonly wholeLgu = computed(() => {
    const said = sent(this.list()?.whole_lgu_staff);
    if (said !== null || this.staff().state !== 'ready') return said;
    return this.staff().rows.filter((u) => u.scope === 'lgu' && !u.disabled_at).length;
  });
  private wholeText(whole: number, whom: string) {
    return plural(whole, 'staff member', 'staff members') + ' of the whole LGU ' + (whole === 1 ? 'serves ' : 'serve ') + whom;
  }

  // ---------------------------------------------------------------- one barangay
  /** The barangay named in the address: its short name, or its id or full name in a link from elsewhere. */
  private readonly openId = signal('');
  protected readonly picked = computed(() => {
    const id = this.openId().toLowerCase();
    return (id && this.rows().find((b) => [b.id, b.code, b.name].some((x) => String(x).toLowerCase() === id))) || null;
  });
  protected readonly hall = computed<HallCard | null>(() => this.hallOf().get(this.picked()?.name.toLowerCase() ?? '') ?? null);
  protected readonly hallLink = computed(() => {
    if (!this.may().keepsHalls || (this.halls().state === 'ready' && !this.hall())) return 'See it in Directory';
    return this.hall()?.missing ? 'Add it in Directory' : 'Change it in Directory';
  });
  protected about(b: BarangayFacts) {
    return [
      b.alt_name ? 'Also called ' + b.alt_name + '.' : '',
      b.population_2020 ? num(b.population_2020) + ' people in the 2020 census.' : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  protected inApp(b: BarangayFacts) {
    const can = sent(b.residents_in_app);
    if (can === null) return 'With and without the app.';
    if (!can) return 'None of them can sign in to the app.';
    if (can === b.residents) return can === 1 ? 'They can sign in to the app.' : 'All of them can sign in to the app.';
    return num(can) + ' of them can sign in to the app.';
  }
  protected readonly itsStaff = computed(() => {
    const name = this.picked()?.name;
    const { state, rows } = this.staff();
    if (!name || (state !== 'ready' && !rows.length)) return null;
    const mine = rows.filter((u) => Array.isArray(u.scope) && u.scope.includes(name));
    const on = mine.filter((u) => !u.disabled_at).sort((a, b) => a.name.localeCompare(b.name));
    const off = mine.length - on.length;
    return {
      names: on.slice(0, NAMES),
      count: on.length,
      off: off ? plural(off, 'more account is', 'more accounts are') + ' turned off.' : '',
    };
  });
  /** Who serves it: with its own staff named or counted, and always the staff of the whole LGU. */
  protected readonly staffText = computed(() => {
    const named = this.may().staff ? this.itsStaff() : null;
    const own = named ? named.count : sent(this.picked()?.scoped_staff);
    let said = '';
    if (own === 0) said = 'None. ';
    else if (named) said = named.count > NAMES ? 'And ' + num(named.count - NAMES) + ' more. ' : '';
    else if (own) said = plural(own, 'staff member', 'staff members') + '. ';
    const whole = this.wholeLgu();
    const all = whole === null ? 'Staff of the whole LGU serve it' : this.wholeText(whole, 'it');
    return said + all + (own ? ' too.' : '.');
  });
  protected readonly itsCenters = computed(() => {
    const id = this.picked()?.id;
    const { state, rows } = this.centers();
    if (!id || (state !== 'ready' && !rows.length)) return null;
    return rows
      .filter((c) => c.state.profile.barangay_id === id)
      .map((c) => {
        const p = c.state.profile;
        return { id: c.id, name: p.name, status: p.reported_status, tone: toneOf(p.reported_status), room: p.reported_capacity };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly ownStaff = computed(() => this.itsStaff()?.count ?? 0);
  protected readonly ownCenters = computed(() => this.itsCenters()?.length ?? 0);
  /** The whole row opens the barangay; the keys come back to the button in it. */
  protected openRow(b: BarangayFacts, row: HTMLElement) {
    row.querySelector<HTMLElement>('.rowpick')?.focus({ preventScroll: true });
    this.open(b);
  }
  protected open(b: BarangayFacts) {
    this.note.set('');
    this.openId.set(b.code || b.id);
  }
  protected shut() {
    this.openId.set('');
  }

  constructor() {
    this.readAddress(inject(ActivatedRoute).snapshot.queryParamMap);
    keepInAddress(
      () => ({
        q: this.find().trim() || null,
        show: this.show() === 'all' ? null : this.show(),
        sort: this.sort() === 'name' ? null : this.sort(),
        page: this.page() ? String(this.page() + 1) : null,
        id: this.openId() || null,
      }),
      (q) => {
        this.readAddress(q);
        this.checkLink();
      },
    );
    // Another person (See as), not every quiet refresh of the same one's access.
    const who = computed(() => this.access.current().id);
    effect(() => {
      who();
      untracked(() => {
        this.turn++;
        this.list.set(null);
        this.halls.set(unread());
        this.staff.set(unread());
        this.centers.set(unread());
        void this.load();
      });
    });
    // Names are read when somebody asks about a barangay, once; what couldn't be read is tried again with the next one.
    effect(() => {
      if (!this.picked()) return;
      untracked(() => {
        const wants = (p: Part<unknown>) => p.state === 'idle' || p.state === 'failed';
        if (this.may().staff && wants(this.staff())) void this.readStaff();
        if (this.may().centers && wants(this.centers())) void this.readCenters();
      });
    });
  }
  private readAddress(q: ParamMap) {
    const show = q.get('show') as Show | null,
      sort = q.get('sort') as Sort | null;
    this.find.set(q.get('q') ?? '');
    this.show.set(show && Object.hasOwn(SHOW, show) ? show : 'all');
    this.sort.set(sort && Object.hasOwn(SORT, sort) ? sort : 'name');
    this.page.set(Math.max(0, (parseInt(q.get('page') ?? '', 10) || 1) - 1));
    this.openId.set(q.get('id') ?? q.get('open') ?? '');
  }
  /** A link that names a barangay opens it with its row in view; one that names something else says so. */
  private checkLink() {
    if (!this.openId() || !this.rows().length) return;
    const b = this.picked();
    if (!b) {
      this.openId.set('');
      this.note.set('The barangay in this link isn’t on the list. These are all ' + this.rows().length + '.');
      return;
    }
    const at = this.shown().findIndex((x) => x.id === b.id);
    if (at >= 0) this.page.set(Math.floor(at / ROWS));
  }

  // ---------------------------------------------------------------- reading
  /** Goes up with another person: an answer that was asked for before is thrown away. */
  private turn = 0;
  private seq = 0;
  /** A read that fails takes nothing away: the rows stay, with since when; only a refusal clears them. */
  protected async load() {
    const mine = ++this.seq;
    this.reading.set(true);
    void this.readHalls();
    if (this.staff().state === 'ready') void this.readStaff();
    if (this.centers().state === 'ready') void this.readCenters();
    try {
      const list = await this.api.get<BarangayFactsList>('/staff/settings/barangays');
      if (mine !== this.seq) return;
      const first = !this.rows().length;
      this.list.set(list);
      this.readAt.set(new Date().toISOString());
      this.error.set('');
      if (first) this.checkLink();
    } catch (e) {
      if (mine !== this.seq) return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.list.set(null);
      this.error.set(describeError(e));
    } finally {
      if (mine === this.seq) this.reading.set(false);
    }
  }
  /** What residents see in the app; it needs no access of its own. */
  protected readHalls() {
    return this.fill(this.halls, async () => {
      const r = await this.api.get<{ barangay_halls?: HallFacts[] }>('/directory', { anonymous: true });
      return r.barangay_halls ?? [];
    });
  }
  protected readStaff() {
    return this.fill(this.staff, () =>
      allPages((cursor) =>
        this.api.get<{ items: StaffAccount[]; next_cursor?: string | null }>('/staff/users', { query: { limit: 100, cursor } }),
      ),
    );
  }
  protected readCenters() {
    return this.fill(this.centers, () => allPages((cursor) => this.centersApi.list(cursor)));
  }
  private async fill<T>(part: WritableSignal<Part<T>>, read: () => Promise<T[]>) {
    const mine = this.turn;
    part.update((p) => ({ ...p, state: 'reading' }));
    try {
      const rows = await read();
      if (mine === this.turn) part.set({ state: 'ready', rows });
    } catch {
      if (mine === this.turn) part.update((p) => ({ ...p, state: 'failed' }));
    }
  }
}
