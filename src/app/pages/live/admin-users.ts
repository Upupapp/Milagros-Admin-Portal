import { Location } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../../core/access';
import { keepInAddress } from '../../core/address-filters';
import { BARANGAYS } from '../../core/barangays';
import { shownFrom } from '../../core/dates';
import { keepSearch } from '../../core/list-search';
import { tabByKey } from '../../core/nav';
import { officeAccessGate } from '../../core/office-access-api';
import { needingOffice } from '../../core/office-needs';
import {
  accessChange,
  accountHas,
  noRole,
  nothingChanges,
  opensText,
  pagesOf,
  roleName,
  scopeShort,
  tabsOf,
  type StaffAccount,
} from '../../core/staff-accounts';
import { TypedParts, typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { TableFoot, TableSearch } from '../board/table-tools';
import { FilterPanel } from '../filter-panel';
import { PageFrame } from '../page-frame';
import { pageOf } from '../pager';
import { AdminUserPanel } from './admin-user-panel';
import { AsOf, ListState } from './live-bits';
import { AUTO_REFRESH, AutoRefresh } from './live-refresh';
import { officeShortName } from './relief-kit';
import { StaffBook } from './staff-book';

/** Whom the list shows: everybody, or those for whom something is to be done. "on" and "off" are the Status in Filters. */
const SHOWS = ['all', 'no-email', 'nothing', 'no-barangay', 'needs-office', 'different', 'off', 'on'] as const;
type Show = (typeof SHOWS)[number];
/** The quick choices above the list, each with its number; one with nobody in it is left out. */
const QUICK: readonly { key: Show; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'no-email', label: 'No email yet' },
  { key: 'nothing', label: 'Opens nothing yet' },
  { key: 'no-barangay', label: 'No barangay yet' },
  { key: 'needs-office', label: 'Needs an office' },
  { key: 'different', label: 'Different from their role' },
  { key: 'off', label: 'Turned off' },
];
/** What a quick choice means for these people, and what to do for them. */
const SAYS: Partial<Record<Show, { what: string; todo: string }>> = {
  'no-email': { what: "They can't sign in yet. An email can't be added here. The system administrator can do it.", todo: '' },
  nothing: { what: 'They can sign in but open nothing.', todo: 'Open a person to give them a role.' },
  'no-barangay': { what: 'They open pages but see no records in them.', todo: 'Open a person to choose their barangays.' },
  'needs-office': { what: 'They open a Sakuna list that stays empty until they have an office.', todo: '' },
  different: {
    what: 'They can do more or less than their role gives.',
    todo: 'Open a person to see it, or to go back to the role.',
  },
  off: { what: "They can't sign in.", todo: 'Open a person to turn the account on again.' },
};
/** Filter values that aren't a name: no role or office yet, and people who work for the whole LGU. */
const NONE = 'none',
  WHOLE = 'whole-lgu';
const SIZE = 10;
/** A list left open reads itself again this often, and when somebody comes back to the tab. */
const QUIET = { ...AUTO_REFRESH, intervalMs: 5 * 60_000 };
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** One person as the list shows them. */
interface Row {
  u: StaffAccount;
  /** The role as Roles calls it today, and what the Role filter knows it by. */
  role: string;
  roleKey: string;
  /** Their role's office, short; '' when it has none. */
  office: string;
  /** Under the role: "MSWDO · different from the role". */
  small: string;
  /** The email in two parts, so a long one breaks at the @. */
  mail: [string, string] | null;
  barangays: string;
  opens: string;
  is: ReadonlySet<Show>;
}

/**
 * Admin users (26 Dec 2026): everybody who has a staff account, on one list. The quick choices above it name the people for
 * whom something is to be done; search, filters and order find one person among many. A row opens that person from the right
 * (`admin-user-panel.ts`), where everything about them is changed.
 *
 * The whole list is read at once (`staff-book.ts`), so a search, a filter and a number always count everybody. What is
 * chosen stays in the address, except the search, which is a person's name. `?person=` opens somebody, whether or not they
 * are on the page of the list that is in view, and is followed when it changes while the page is open.
 */
@Component({
  selector: 'app-live-admin-users',
  imports: [AdminUserPanel, AsOf, FilterPanel, Icon, ListState, PageFrame, RouterLink, TableFoot, TableSearch],
  providers: [StaffBook, TypedParts],
  template: `
    <app-page-frame [tab]="tab" active="admin-users" title="Admin users" desc="Everybody with a staff account, and what they can do." [live]="true">
      @if (mayOverview()) { <a inBanner class="btn ghost" routerLink="/access/permissions/office-access">Who has which offices</a> }
      @if (book.may('Grant')) { <a inBanner class="btn light" routerLink="/access/admin-users/create"><app-icon name="plus" [size]="16" />Create staff account</a> }
      @if (book.people()) { <div besideTabs class="quick" role="group" aria-label="Quick choices">@for (c of quick(); track c.key) { <button type="button" class="filter" [attr.aria-pressed]="show() === c.key" (click)="choose(c.key)">{{ c.label }} <b>{{ c.n }}</b></button> }</div> }
      <app-as-of besideTabs [at]="book.at()" [busy]="book.busy()" label="Read the list again" (again)="book.refresh()" />
    </app-page-frame>

    <section class="card tcard" aria-label="Staff accounts">
      @if (book.people()) {
        <div class="ttools">
          <app-table-search label="Search name, email or role" placeholder="Search name, email or role" [value]="words()" (valueChange)="search($event)" />
          <app-filter-panel align="right" [active]="filters().length" [results]="list().length" [noun]="['person', 'people']" (clear)="clear(false)">
            @if (book.roles()) {
              <label class="fl"><span>Office</span><select aria-label="Office" [value]="office()" (change)="change(office, $event)"><option value="">Any</option>@for (o of officeList(); track o) { <option [value]="o" [selected]="o === office()">{{ o }}</option> }<option [value]="none" [selected]="office() === none">No office</option></select></label>
            }
            <label class="fl"><span>Role</span><select aria-label="Role" [value]="role()" (change)="change(role, $event)"><option value="">Any</option>@for (r of roleList(); track r.key) { <option [value]="r.key" [selected]="r.key === role()">{{ r.title }}</option> }<option [value]="none" [selected]="role() === none">No role yet</option></select></label>
            <label class="fl"><span>Barangay</span><select aria-label="Barangay" [value]="barangay()" (change)="change(barangay, $event)"><option value="">Any</option><option [value]="whole" [selected]="barangay() === whole">Whole LGU</option>@for (b of barangays; track b) { <option [value]="b" [selected]="b === barangay()">{{ b }}</option> }</select></label>
            <label class="fl"><span>Status</span><select aria-label="Status" [value]="status()" (change)="setStatus($any($event.target).value)"><option value="">Any</option><option value="on" [selected]="status() === 'on'">Turned on</option><option value="off" [selected]="status() === 'off'">Turned off</option></select></label>
          </app-filter-panel>
          <label class="vfield"><span>Order</span><select aria-label="Order" [value]="order()" (change)="change(order, $event)"><option value="" [selected]="!order()">A to Z</option><option value="new" [selected]="order() === 'new'">Newest first</option></select></label>
        </div>
        @if (says() || filters().length) {
          <div class="chosen" role="group" aria-label="What the list shows now">
            @if (says(); as s) { <p>{{ s }} @if (show() === 'needs-office' && mayOverview() && book.may('Grant') && book.may('Revoke')) {<a class="word" routerLink="/access/permissions/office-access" [queryParams]="{ show: 'needs' }">Give them an office</a>}</p> }
            @for (f of filters(); track f.key) { <button type="button" class="filter on" (click)="drop(f.key)" [attr.aria-label]="'Take away the filter ' + f.words">{{ f.words }}<app-icon name="x" [size]="14" /></button> }
            <button type="button" class="word" (click)="clear(true)">Clear</button>
          </div>
        }
        @if (unsure(); as what) { <p class="unsure" role="status">{{ what }} <button type="button" class="word in" (click)="book.refresh()">Try again</button></p> }
      }
      <app-list-state [loading]="!book.people()" [error]="trouble()" [count]="list().length" what="the staff accounts" [empty]="empty()" [hint]="hint()" [icon]="rows().length ? 'search' : 'users'" (retry)="book.refresh()" />
      @if (list().length) {
        <div class="list"><table class="people"><caption class="sr-only">Staff accounts</caption>
          <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Barangays</th><th scope="col">Opens</th><th class="go" scope="col"><span class="sr-only">Open the person</span></th></tr></thead>
          <tbody>
            @for (r of shown(); track r.u.id) {
              <tr [class.on]="r.u.person_id === person()" [class.off]="!!r.u.disabled_at" (click)="pick(r.u, $event)">
                <td class="n"><div class="l1"><button type="button" class="nm" aria-haspopup="dialog">{{ r.u.name }}</button>@if (r.u.disabled_at) { <span class="pill plain tone-slate">Turned off</span> }@if (!r.mail) { <span class="pill plain tone-gold ph">No email yet</span> }</div>
                  @if (r.mail; as m) { <span class="s ml">{{ m[0] }}<wbr>{{ m[1] }}</span> } @else { <span class="s ml warn">No email yet: can't sign in</span> }</td>
                <td class="r"><span>{{ r.role }}</span>@if (r.small) { <span class="s">{{ r.small }}</span> }</td>
                <td class="b">@if (r.is.has('no-barangay')) { <span class="pill plain tone-gold">No barangay yet</span> } @else {<ng-container>{{ r.barangays }}</ng-container>}</td>
                <td class="o">@if (r.opens) {<ng-container>{{ r.opens }}</ng-container>} @else { <span class="pill plain tone-gold">Opens nothing yet</span> }</td>
                <td class="go" aria-hidden="true"><app-icon name="chevron" [size]="16" /></td>
              </tr>
            }
          </tbody>
        </table></div>
        <app-table-foot [total]="list().length" [size]="size" label="Pages of staff accounts" [(page)]="page" />
      }
    </section>

    @for (id of opened(); track id) { <app-admin-user-panel [who]="id" [change]="asked()" (closed)="close()" /> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    /* On a touch screen every small control here is as high as a button. */
    @media (pointer: coarse) { :host { --ctl-sm: var(--ctl); } }
    /* Admin users has no tabs of its own: their empty place would push the quick choices to the right. */
    app-page-frame ::ng-deep app-access-tabs:empty { display: none; }
    .quick { flex: 1 1 0; min-width: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); } .quick b { font-weight: 500; font-variant-numeric: tabular-nums; }
    app-as-of { align-self: flex-start; }
    /* On a phone the choices and the time share their lines, so no choice stands alone beside a gap. */
    @media (max-width: 700px) { .quick { display: contents; } app-as-of { margin-left: auto; } }
    .tcard { padding: 0; overflow: visible; }
    .ttools { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-5); border-bottom: 1px solid var(--line); }
    .chosen { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-5); border-bottom: 1px solid var(--line); font-size: var(--fs-sm); color: var(--slate); }
    .chosen p { flex: 1 1 18rem; margin: 0; } .chosen .word { margin-left: auto; } .chosen p .word { margin-left: 0; }
    .unsure { margin: 0; padding: var(--s-2) var(--s-5); border-bottom: 1px solid var(--line); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); }
    .word { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-weight: 500; text-decoration: none; cursor: pointer; }
    .word:hover { text-decoration: underline; } .word.in, a.word { min-height: 0; text-decoration: underline; text-underline-offset: .15em; }
    app-list-state:not(:empty) { display: block; padding: var(--s-3) var(--s-5); }
    .list { container: people / inline-size; }
    .people { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th { padding: var(--s-2) var(--s-3); border-bottom: 1px solid var(--line); background: var(--paper); color: var(--muted); font-size: var(--fs-2xs); font-weight: 500; letter-spacing: .04em; text-transform: uppercase; text-align: left; }
    td { height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-bottom: 1px solid var(--line); color: var(--slate); font-size: var(--fs-sm); line-height: 1.35; vertical-align: middle; }
    th:first-child, td:first-child { width: 30%; padding-left: var(--s-5); } th:nth-child(2) { width: 27%; } th:nth-child(3) { width: 17%; } th.go { width: var(--ctl-xl); }
    .go { color: var(--muted); }
    tbody tr { cursor: pointer; } tbody tr:hover { background: var(--paper); } tbody tr.on { background: var(--brand-50); } tbody tr.off td { color: var(--muted); }
    .l1 { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--s-2); }
    .nm { padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-size: var(--fs-md); font-weight: 500; text-align: left; cursor: pointer; } tr:hover .nm { text-decoration: underline; }
    .r > span:first-child { color: var(--ink); } .off .r > span:first-child { color: inherit; }
    .s { display: block; color: var(--muted); font-size: var(--fs-xs); } .s.warn { color: var(--gold-800); }
    .pill { padding-block: 0; } .ph { display: none; }
    /* On a phone each person is three lines: the name, and the state only when something is the matter; the role; where they
       work and what they open. The whole of it can be pressed. */
    @container people (max-width: 40rem) {
      .people, .people tbody { display: block; } .people thead { display: none; }
      .people tr { display: grid; grid-template-columns: fit-content(50%) minmax(0, 1fr) var(--s-5); align-items: center; gap: var(--s-0) var(--s-2); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
      .people td, .people td:first-child { display: block; width: auto; height: auto; padding: 0; border: 0; }
      .people .n, .people .r { grid-column: 1 / 3; } .people .r { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); }
      .people .b { grid-column: 1; align-self: start; } .people .o { grid-column: 2; align-self: start; } .people .go { grid-column: 3; grid-row: 1 / span 3; }
      .people .ml { display: none; } .people .ph { display: inline-flex; }
    }
  `,
})
export class LiveAdminUsers {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly access = inject(AccessService);
  protected readonly book = inject(StaffBook);
  private readonly parts = inject(TypedParts);
  /** Asks before something chosen in an open box is lost: Back, a link, another person (`core/typed-work.ts`). */
  readonly typed = typedWork({
    read: () => ({ parts: this.parts.read() }),
    ask: 'This isn’t saved yet. Leave it and discard what you entered?',
  });

  protected readonly tab = tabByKey('access')!;
  protected readonly size = SIZE;
  protected readonly none = NONE;
  protected readonly whole = WHOLE;
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly mayOpen = computed(() => canOpenSub(this.access.current(), 'access', 'admin-users'));
  protected readonly mayOverview = computed(() => officeAccessGate(this.access.current()) === 'ok');

  // ---- What is chosen. Kept in the address, except the search.
  protected readonly show = signal<Show>('all');
  protected readonly office = signal('');
  protected readonly role = signal('');
  protected readonly barangay = signal('');
  /** '' is A to Z, 'new' the newest account first. */
  protected readonly order = signal('');
  protected readonly page = signal(0);
  protected readonly words = signal('');

  /** Everybody, with what the list says about them. */
  protected readonly rows = computed<Row[]>(() => {
    const people = this.book.people() ?? [],
      roles = this.book.roles(),
      lists = this.book.offices();
    const needs = needingOffice(people, lists ?? [], (key) => roles?.find((r) => r.key === key));
    return people.map((u): Row => {
      const role = this.book.roleOf(u),
        opens = opensText(u),
        on = !u.disabled_at,
        is = new Set<Show>([on ? 'on' : 'off']);
      if (on && !u.email) is.add('no-email');
      if (on && !u.super_admin) {
        if (!opens) is.add('nothing');
        else if (u.scope !== 'lgu' && !u.scope.length && pagesOf(tabsOf(u)).some((s) => !tabByKey(s.key)?.lguOnly)) is.add('no-barangay');
        if (needs.has(u.person_id)) is.add('needs-office');
        if (role?.grant && !nothingChanges(accessChange(role.grant, tabsOf(u)))) is.add('different');
      }
      const office = officeShortName(role?.office?.trim() ?? ''),
        differs = is.has('different'),
        at = u.email?.indexOf('@') ?? -1;
      return {
        u,
        role: roleName(u, role),
        roleKey: noRole(u) ? NONE : (u.role_key ?? u.role),
        office,
        small: office ? office + (differs ? ' · different from the role' : '') : differs ? 'Different from the role' : '',
        mail: u.email ? [at > 0 ? u.email.slice(0, at) : u.email, at > 0 ? u.email.slice(at) : ''] : null,
        barangays: scopeShort(u.scope),
        opens,
        is,
      };
    });
  });
  /** Those the search and the filters leave, before a quick choice: the numbers above the list count these. */
  private readonly found = computed(() => {
    const words = this.words(),
      office = this.office(),
      role = this.role(),
      where = this.barangay();
    return this.rows().filter(
      ({ u, ...r }) =>
        (!office || (office === NONE ? !r.office : r.office === office)) &&
        (!role || r.roleKey === role) &&
        (!where || (where === WHOLE ? u.scope === 'lgu' : u.scope !== 'lgu' && u.scope.includes(where))) &&
        accountHas(u, r.role, words),
    );
  });
  protected readonly quick = computed(() =>
    QUICK.map((c) => ({ ...c, n: c.key === 'all' ? this.found().length : this.found().filter((r) => r.is.has(c.key)).length })).filter(
      (c) => c.key === 'all' || c.n > 0 || c.key === this.show(),
    ),
  );
  protected readonly list = computed(() => {
    const show = this.show(),
      rows = this.found().filter((r) => show === 'all' || r.is.has(show));
    // The server gives the first account made first.
    return this.order() === 'new' ? rows.reverse() : rows.sort((a, b) => byName(a.u.name, b.u.name));
  });
  protected readonly shown = computed(() => pageOf(this.list(), this.page(), SIZE).rows);

  protected readonly status = computed(() => (this.show() === 'on' || this.show() === 'off' ? this.show() : ''));
  /** The offices and roles somebody here has; one the address asks for stays a choice when nobody has it now. */
  protected readonly officeList = computed(() => {
    const on = this.office();
    const all = [...this.rows().map((r) => r.office), on === NONE ? '' : on];
    return [...new Set(all.filter(Boolean))].sort(byName);
  });
  protected readonly roleList = computed(() => {
    const all = new Map(this.rows().map((r) => [r.roleKey, r.role] as const)),
      on = this.role();
    if (on && !all.has(on)) all.set(on, this.book.roles()?.find((r) => r.key === on)?.title ?? 'A role nobody has');
    all.delete(NONE);
    return [...all].map(([key, title]) => ({ key, title })).sort((a, b) => byName(a.title, b.title));
  });
  /** What Filters holds now, in words, so it is plain why somebody isn't in the list. */
  protected readonly filters = computed(() => {
    const office = this.office(),
      role = this.role(),
      where = this.barangay(),
      status = this.status();
    const out: { key: 'office' | 'role' | 'barangay' | 'status'; words: string }[] = [];
    if (office) out.push({ key: 'office', words: office === NONE ? 'No office' : 'Office: ' + office });
    if (role)
      out.push({
        key: 'role',
        words: role === NONE ? 'No role yet' : 'Role: ' + (this.roleList().find((r) => r.key === role)?.title ?? role),
      });
    if (where) out.push({ key: 'barangay', words: where === WHOLE ? 'Whole LGU' : 'Barangay: ' + where });
    if (status) out.push({ key: 'status', words: status === 'on' ? 'Turned on' : 'Turned off' });
    return out;
  });
  /** One line about a quick choice, or about those a barangay leaves out. */
  protected readonly says = computed(() => {
    const s = SAYS[this.show()];
    if (s) return this.book.may('Grant') || this.book.may('Revoke') ? (s.what + ' ' + s.todo).trim() : s.what;
    const where = this.barangay(),
      n = where && where !== WHOLE ? this.rows().filter((r) => r.is.has('on') && r.u.scope === 'lgu').length : 0;
    return n
      ? `${n === 1 ? 'One person works' : n + ' people work'} for the whole LGU, so also for ${where}. They aren't in this list.`
      : '';
  });

  protected readonly trouble = computed(() => {
    const why = this.book.error();
    if (!why) return '';
    return this.book.people()
      ? "The list couldn't be read again. " + why + shownFrom(this.book.at())
      : "The staff accounts couldn't be read. " + why;
  });
  /** What the list can't say because the roles or the offices couldn't be read. */
  protected readonly unsure = computed(() => {
    const roles = !!this.book.rolesError() && !this.book.roles(),
      offices = !!this.book.officesError() && !this.book.offices();
    if (!roles && !offices) return '';
    const cant = [roles ? 'who differs from their role' : '', offices ? 'who needs an office' : ''].filter(Boolean).join(' or ');
    return `The ${roles && offices ? 'roles and the offices' : roles ? 'roles' : 'offices'} couldn't be read, so this list can't say ${cant}.`;
  });
  protected readonly empty = computed(() => {
    const words = this.words().trim();
    if (!this.rows().length) return 'No staff accounts yet.';
    if (words) return `Nobody matches “${words}”.`;
    return this.show() === 'off' && this.filters().length === 1 ? 'Nobody is turned off.' : 'Nobody is in this list now.';
  });
  protected readonly hint = computed(() => {
    const words = this.words().trim();
    if (!this.rows().length) return this.book.may('Grant') ? 'Create staff account makes the first one.' : '';
    if (!words) return 'Clear brings everybody back.';
    const more = this.rows().filter((r) => accountHas(r.u, r.role, words)).length;
    return more
      ? (more === 1 ? 'One person matches' : more + ' people match') + ' without what is chosen above. Clear brings everybody back.'
      : 'Check the spelling, or search by email or role.';
  });

  // ---- The open person
  /** The person who is open, by their id; '' for none. */
  protected readonly person = signal('');
  /** One panel per person: another one starts afresh. */
  protected readonly opened = computed(() => (this.person() ? [this.person()] : []));
  /** What a link asked to change at once: name, role or barangays. */
  protected readonly asked = signal('');
  /** The browser is on its way back to the list, asked by Close. */
  private goingBack = false;

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    this.words.set(q.get('q') ?? '');
    this.fromAddress(q);
    keepInAddress(
      () => ({ ...this.want(), change: null, q: null }),
      (p) => this.fromAddress(p),
    );
    keepSearch(
      'admin-users',
      () => this.words(),
      (words) => this.words.set(words),
    );
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((p) => this.follow(p));

    // Read when the page opens, and again when the person signed in may see more or less.
    const who = computed(() =>
      [
        this.access.signedIn()?.id,
        this.access.current().id,
        this.mayOpen(),
        this.book.mayReadRoles(),
        this.book.mayReadOffices(),
        this.book.superAdmin(),
      ].join('|'),
    );
    effect(() => {
      who();
      untracked(() => {
        if (this.mayOpen()) this.book.refresh();
      });
    });
    const quiet = new AutoRefresh(async () => {
      if (this.mayOpen()) await this.book.load();
      return !this.book.error();
    }, QUIET);
    quiet.start();
    inject(DestroyRef).onDestroy(() => quiet.stop());
  }

  // ---- Choosing
  private want(): Record<string, string | null> {
    return {
      show: this.show() === 'all' ? null : this.show(),
      office: this.office() || null,
      role: this.role() || null,
      barangay: this.barangay() || null,
      sort: this.order() || null,
      page: this.page() ? String(this.page() + 1) : null,
    };
  }
  private fromAddress(q: ParamMap) {
    const show = q.get('show'),
      where = q.get('barangay') ?? '';
    this.show.set(SHOWS.find((s) => s === show) ?? 'all');
    this.office.set(q.get('office') ?? '');
    this.role.set(q.get('role') ?? '');
    this.barangay.set(where === WHOLE || this.barangays.includes(where) ? where : '');
    this.order.set(q.get('sort') === 'new' ? 'new' : '');
    this.page.set(Math.max(0, Math.trunc(Number(q.get('page')) || 1) - 1));
  }
  protected choose(key: Show) {
    this.show.set(this.show() === key ? 'all' : key);
    this.page.set(0);
  }
  protected search(words: string) {
    this.words.set(words);
    this.page.set(0);
  }
  protected change(what: { set(v: string): void }, e: Event) {
    what.set((e.target as HTMLSelectElement).value);
    this.page.set(0);
  }
  protected setStatus(v: string) {
    this.show.set(v === 'on' || v === 'off' ? v : 'all');
    this.page.set(0);
  }
  protected drop(key: 'office' | 'role' | 'barangay' | 'status') {
    if (key === 'status') this.show.set('all');
    else this[key].set('');
    this.page.set(0);
  }
  /** Everybody again: the filters, and with `all` also the quick choice and the search. */
  protected clear(all: boolean) {
    this.office.set('');
    this.role.set('');
    this.barangay.set('');
    if (all || this.status()) this.show.set('all');
    if (all) this.words.set('');
    this.page.set(0);
  }

  // ---- Opening and closing a person
  /** A press anywhere in a row. Words marked to copy them are no press. */
  protected pick(u: StaffAccount, e: Event) {
    if (e instanceof MouseEvent && e.detail && String(window.getSelection() ?? '').trim()) return;
    // The keys go back to this name when the person is closed.
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.nm')?.focus({ preventScroll: true });
    if (u.person_id === this.person()) return;
    this.asked.set('');
    this.person.set(u.person_id);
    if (!this.goingBack) this.toAddress(u.person_id, true);
  }
  /** Close leads back to the list the way the browser's Back does, so the history doesn't fill up with people. */
  protected close() {
    if (!this.person()) return;
    this.person.set('');
    const came = this.location.getState() as { fromList?: boolean } | null;
    if (came?.fromList) {
      this.goingBack = true;
      this.location.back();
    } else this.toAddress('', false);
  }
  private toAddress(person: string, opening: boolean) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { ...this.want(), person: person || null },
      queryParamsHandling: 'merge',
      ...(opening ? { state: { fromList: true } } : { replaceUrl: true }),
    });
  }
  /**
   * The address names another person, or none: Back, a link, or the search on top, which leads here while the page is open
   * (26 Dec 2026: it changed the address and opened nobody).
   */
  private follow(q: ParamMap) {
    const id = q.get('person') ?? '',
      now = this.person();
    if (this.goingBack) {
      this.goingBack = false;
      // Somebody else was pressed before the browser was back.
      if (now && now !== id) this.toAddress(now, true);
      if (now || !id) return;
    }
    if (id === now) return;
    if (now && !this.typed.leave()) {
      // They stay with what they typed: the address says so again.
      this.toAddress(now, false);
      return;
    }
    this.asked.set(q.get('change') ?? '');
    this.person.set(id);
  }
}
