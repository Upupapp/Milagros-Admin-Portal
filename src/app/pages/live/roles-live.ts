import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { AdminPermissionsApi } from '../../core/admin-permissions-api';
import { ApiError, describeError, isStaleWrite } from '../../core/api-client';
import { CoordinationApi } from '../../core/coordination-api';
import { dateShort, shownFrom } from '../../core/dates';
import { noAnswer } from '../../core/lost-answer';
import { fromMenu } from '../../core/menu-link';
import { tabByKey } from '../../core/nav';
import { OfficeAccessApi } from '../../core/office-access-api';
import { givesEveryContact } from '../../core/office-fill';
import type { GrantDraft } from '../../core/permission-draft';
import { type Holder, RoleBehind } from '../../core/role-behind';
import { type GiveTo, RoleGiving } from '../../core/role-give';
import { listWords, moneyWords, opensSections, opensWithPages, people, sameTitleAs, someNames, titleProblem } from '../../core/role-rules';
import { type RoleRecord, RolesApi } from '../../core/roles-api';
import { Toasts } from '../../core/toast';
import { typedWork } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { NotHere } from '../not-here';
import { PageFrame } from '../page-frame';
import { TabKeys } from '../tab-keys';
import { GrantEditor } from './grant-editor';
import { AsOf, ListState } from './live-bits';
import { RoleChanges } from './role-changes';
import { RoleDelete, type RoleGone } from './role-delete';
import { type RoleBody, RoleDraft } from './role-draft';
import { roleContactsText } from './role-gives';
import { RoleContactsEditor, RoleDetails, RoleOfficesEditor, officesMissing, roleOfficesText } from './role-parts';
import { RolePeople } from './role-people';
import { RolesList, RolesListState, changedHere, madeHere } from './roles-list';
import { SaveBar, type WaitingPart } from './save-bar';

type RoleTab = 'details' | 'access' | 'offices' | 'contacts' | 'people';
const TABS: { key: RoleTab; label: string }[] = [
  { key: 'details', label: 'Details' },
  { key: 'access', label: 'What this role can do' },
  // Owner, 19 Dec 2026 (option A): whose records its people see in each Sakuna section, on the role.
  { key: 'offices', label: 'Offices' },
  { key: 'contacts', label: 'Emergency contacts' },
  { key: 'people', label: 'People' },
];
/** What a refused save calls the fields. */
const LABELS = {
  title: 'Title',
  office: 'Office',
  note: 'Who is it for',
  contacts: 'Emergency contacts',
  offices: 'Offices',
  grant: 'What this role can do',
};
const byTitle = (a: RoleRecord, b: RoleRecord) => a.title.localeCompare(b.title);
/** Who holds a role is their person ids; an older server sent their names. */
const tidyRole = (r: RoleRecord): RoleRecord => ({
  ...r,
  holders: ((r.holders ?? []) as unknown[]).map((h) =>
    typeof h === 'string' ? h : String((h as { person_id?: string }).person_id ?? (h as { name?: string }).name ?? ''),
  ),
});
/** Where scrolling means something; the test browser has none. */
const canScroll = () => typeof window !== 'undefined' && !/jsdom/i.test(navigator.userAgent);

/**
 * Access control › Roles (owner, 18 Dec 2026, option B: everything a role gives is set on the role). Owner's polish of
 * Administration, 26 Dec 2026: the list has the page to itself, and a role takes the whole page, its name in the green top and
 * its parts as tabs beside the way back. One bar at the bottom says what isn't saved, for all of it. A new role is made step by step
 * (`role-new.ts`). A role is a preset: changing it reaches nobody who holds it (owner's pick), so after a save the page offers
 * to give it to them again, and People says who is behind.
 */
@Component({
  selector: 'app-roles-live',
  imports: [
    AsOf,
    GrantEditor,
    Icon,
    ListState,
    NotHere,
    PageFrame,
    RoleChanges,
    RoleContactsEditor,
    RoleDelete,
    RoleDetails,
    RoleOfficesEditor,
    RolePeople,
    RolesList,
    RouterLink,
    SaveBar,
    TabKeys,
  ],
  providers: [RoleGiving, RoleBehind],
  template: `
    @if (openKey()) {
      @if (role(); as r) {
        <app-page-frame [tab]="accessTab" active="roles" [title]="r.title" [live]="true" [desc]="about(r)" [pill]="held(r)" [chip]="mark(r)" [backTo]="toList">
          @if (mayChange()) { <a inBanner class="btn light" routerLink="/access/roles/new" [queryParams]="{ from: r.key }"><app-icon name="copy" [size]="16" />Make a copy</a> }
          <div besideTabs class="segbar tabs" role="tablist" aria-label="Parts of this role" appTabKeys>
            @for (t of tabs; track t.key) {
              <button type="button" role="tab" [id]="'rt-' + t.key" [attr.aria-selected]="tab() === t.key" [attr.aria-controls]="tab() === t.key ? 'rp-' + t.key : null" (click)="setTab(t.key)">{{ t.label }} @if (t.key === 'people') {<span class="n">{{ r.holders.length }}</span>}@if (waitsIn(t.key)) {<span class="dot" aria-hidden="true"></span><span class="sr-only">, not saved yet</span>}</button>
            }
          </div>
          <app-as-of besideTabs [at]="at()" [busy]="loading()" label="Refresh this role" (again)="refresh()" />
        </app-page-frame>
        @if (error()) { <p class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" [disabled]="loading()" (click)="refresh()">Try again</button></p> }
        @if (lookOnly()) { <p class="hint">You can look only. Ask the Super Admin if you need to change this.</p> }
        <div class="panel" role="tabpanel" [id]="'rp-' + tab()" [attr.aria-labelledby]="'rt-' + tab()">
          @switch (tab()) {
            @case ('details') {
              <div class="two">
                <section class="card part" aria-label="Details">
                  <app-role-details [value]="draft.details()" (valueChange)="draft.details.set($event)" [locked]="!mayChange() || saving()" [officeNames]="officeNames()" [officesRead]="draft.officesRead()" (again)="readPlaces()" [groupNames]="groupNames()" [titleProblem]="titleWrong()" />
                  @if (mayDelete()) {
                    <p class="del"><span>{{ r.holders.length ? 'Its people get another role first.' : 'Nobody holds it.' }}</span> <button type="button" class="btn small danger" [disabled]="saving() || giving.busy()" (click)="deleting.set(true)"><app-icon name="trash" [size]="14" />Delete this role</button></p>
                  } @else if (notDeleted(); as why) { <p class="del"><span>{{ why }}</span></p> }
                </section>
                <section class="card part" aria-labelledby="sh-h">
                  <h2 id="sh-h">In short</h2>
                  <ul class="short">
                    @for (s of inShort(); track s.tab) {
                      <li><button type="button" (click)="setTab(s.tab)"><span><span class="k">{{ s.label }}</span><span class="v">{{ s.text }}</span></span><app-icon name="chevron" [size]="14" /></button></li>
                    }
                    @if (changed(r)) {
                      <li><button type="button" id="ch-open" [attr.aria-expanded]="changesOpen()" (click)="showChanges(!changesOpen())"><span><span class="k">Changed here</span><span class="v">{{ changesOpen() ? 'Close what was changed' : 'See what was changed' }}</span></span><app-icon name="chevron" [size]="14" /></button></li>
                    }
                  </ul>
                  @if (money()) { <p class="hint warn">{{ money() }}</p> }
                </section>
              </div>
              @if (changesOpen() && changed(r)) {
                <app-role-changes [role]="r" [catalog]="draft.catalog()" [mayLog]="mayLog()" [mayReset]="mayChange()" [unsaved]="draft.dirty()" [busy]="working()" (putBack)="backToBuiltIn(r)" (closed)="showChanges(false)" />
              }
            }
            @case ('access') {
              <section class="card part" aria-label="What this role can do">
                @if (money()) { <p class="hint warn">{{ money() }}</p> }
                @if (draft.gone().length) { <p class="hint">Not in the portal any more, so {{ draft.gone().length === 1 ? 'it goes' : 'they go' }} off this role the next time its ticks change: {{ goneText() }}.</p> }
                @if (draft.catalog(); as c) {
                  @if (mayChange() && others().length) {
                    <div class="from">
                      <label class="vfield"><span>Start from another role</span>
                        <select aria-label="Start from another role's access" [disabled]="saving()" (change)="copyFrom($any($event.target).value); $any($event.target).value = ''">
                          <option value="">Choose…</option>
                          @for (o of others(); track o.key) { <option [value]="o.key">{{ o.title }}</option> }
                        </select>
                      </label>
                      @if (draft.taken(); as t) { <p class="hint" role="status">Taken over from {{ t.title }}: what it can do, its offices and its emergency contacts. <button type="button" class="btn small" (click)="t.undo()">Undo</button></p> }
                    </div>
                  }
                  <app-grant-editor [catalog]="c" [draft]="draft.ticks()" (draftChange)="draft.ticks.set($event)" subject="this role" [(selected)]="openSection" [canToggle]="toggleCheck" [locked]="saving()" [look]="!editable()" [limited]="draft.details().scope === 'barangay'" [saved]="savedTicks()" />
                } @else if (sectionsProblem() === 'denied') {
                  <p>{{ opens() }}</p>
                  <p class="hint">Each page and action can be seen only by someone who may open What people can do. Ask the Super Admin.</p>
                } @else if (sectionsProblem()) { <p class="note bad" role="alert">The list of pages couldn't be read. <button type="button" class="btn small" (click)="readSections()">Try again</button></p> }
                @else { <p class="hint" role="status">Reading the list of pages…</p> }
              </section>
            }
            @case ('offices') {
              <section class="card part" aria-label="Offices">
                <app-role-offices [value]="draft.offices()" (valueChange)="draft.offices.set($event)" [tabs]="draft.ticks().tabs" [roleOffice]="draft.details().office" [offices]="draft.officeList()" [officesRead]="draft.officesRead()" (again)="readPlaces()" [locked]="!mayChange() || saving()" [accessLink]="true" [superAdminOnly]="!isSuperAdmin()" (toAccess)="setTab('access')" />
              </section>
            }
            @case ('contacts') {
              <section class="card part" aria-label="Emergency contacts">
                <app-role-contacts [draft]="draft.ticks()" (draftChange)="draft.ticks.set($event)" [area]="draft.area()" (areaChange)="draft.area.set($event)" [barangayRole]="draft.details().scope === 'barangay'" [roleOffice]="draft.details().office" [everyContact]="everyContact()" [canToggle]="toggleCheck" [locked]="!editable() || saving()" [areaLocked]="!mayChange()" [superAdminOnly]="!isSuperAdmin()" />
              </section>
            }
            @case ('people') {
              <app-role-people [role]="r" [roles]="roles()" [names]="placeNames()" [officeList]="draft.officeList()" [mayGive]="mayGiveTo()" [mayName]="mayName()" [unsaved]="draft.dirty()" [before]="before()" [ours]="givingKey() === r.key" [(giveOpen)]="giveOpen" [(chosen)]="chosen" (give)="give($event)" />
            }
          }
        </div>
        @if (offer(); as o) {
          <div class="offer" role="region" aria-label="Give the changed role to the people who hold it">
            <p role="status">{{ o.text }}</p>
            @if (!o.wait) {
              <div class="acts">
                <button type="button" class="btn" (click)="after.set('')">{{ o.who ? 'Not now' : 'OK' }}</button>
                @if (o.who) { <button type="button" class="btn" [class.primary]="!o.now.length" (click)="setTab('people')">Choose who</button> }
                @if (o.now.length) { <button type="button" class="btn primary" (click)="giveAgain(o.now)">{{ giveText(o.now) }}</button> }
              </div>
            }
          </div>
        }
      } @else if (loading() || error()) {
        <app-page-frame [tab]="accessTab" active="roles" title="Role" [live]="true" desc="" [backTo]="toList" />
        <app-list-state [loading]="loading()" [error]="error()" what="the role" (retry)="refresh()" />
      } @else if (deletedRole(); as d) {
        <app-page-frame [tab]="accessTab" active="roles" [title]="d.title" [live]="true" [desc]="d.office" pill="Deleted" [backTo]="toList" />
        <section class="card part">
          <p>This role was deleted{{ d.deleted_at ? ' on ' + day(d) : '' }}. Nobody holds it, and it can't be given.</p>
          @if (problemBack()) { <p class="note bad" role="alert">{{ problemBack() }}</p> }
          @if (mayChange()) { <button type="button" class="btn primary self" [disabled]="working()" (click)="putBack(d)">Put back</button> }
        </section>
      } @else {
        <app-not-here what="role" why="It was deleted, or the link is wrong." to="/access/roles" label="See all roles" />
      }
    } @else {
      <app-page-frame [tab]="accessTab" active="roles" title="Roles" [live]="true" desc="What people can do, their offices and their emergency contacts, given to them in one go.">
        @if (mayChange()) { <a inBanner class="btn light" routerLink="/access/roles/new"><app-icon name="plus" [size]="16" />New role</a> }
        @if (roles().length) {
          <div besideTabs class="segbar views" role="group" aria-label="Which roles">
            @for (c of list.choices(); track c.key) { <button type="button" [attr.aria-pressed]="list.view() === c.key" (click)="list.choose(c.key)">{{ c.label }} <span class="n">{{ c.n }}</span></button> }
          </div>
        }
        <app-as-of besideTabs [at]="at()" [busy]="loading()" label="Refresh the roles" (again)="refresh()" />
      </app-page-frame>
      @if (gone(); as g) {
        <section class="card done" aria-labelledby="gone-h">
          <h2 id="gone-h" tabindex="-1">The role {{ g.role.title }} is deleted</h2>
          @if (g.to && g.moved.length) { <p>{{ movedText(g) }}</p> }
          @if (leftToDo(g); as todo) {
            @if (todo.length) {
              <ul aria-label="What is left to do">
                @for (x of todo; track x.id) { <li><a routerLink="/access/admin-users" [queryParams]="{ person: x.id }">{{ x.name }}</a><span>{{ x.words }}</span></li> }
              </ul>
            }
          }
          <button type="button" class="btn self" (click)="gone.set(null)">Close</button>
        </section>
      }
      @if (problemBack()) { <p class="note bad" role="alert">{{ problemBack() }}</p> }
      <app-roles-list [state]="list" [names]="behind.names()" [busy]="loading()" [error]="error()" [removedProblem]="deletedProblem()" [mayPutBack]="mayChange()" [working]="working()" (retry)="refresh()" (putBack)="putBack($event)" />
    }
    <app-save-bar [waits]="waits()" [list]="waiting()" [busy]="saving()" [off]="off()" [problem]="problem()" saveLabel="Save role" (save)="save()" (discard)="discard()" />
    @if (deleting() && role(); as r) {
      <app-role-delete [role]="r" [roles]="roles()" [names]="placeNames()" [officeList]="draft.officeList()" (closed)="closeDelete($event)" (deleted)="wasDeleted($event)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    p { margin: 0; overflow-wrap: anywhere; }
    .hint { font-size: var(--fs-sm); color: var(--muted); }
    .hint.warn { color: var(--gold-800); }
    .views, .tabs { margin-right: auto; }
    /* Every part of a role stays in sight at every width: the tabs go on in a second line, on a phone two by two. */
    .tabs, .views { flex-wrap: wrap; overflow: visible; }
    .tabs [aria-selected='true'] .n { color: var(--brand-100); }
    .dot { flex: none; width: var(--s-2); height: var(--s-2); border-radius: var(--r-pill); background: var(--gold); }
    .panel, .part { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    /* The box for who it is for takes the height that the card beside it has more. */
    .part > app-role-details { flex: 1 0 auto; }
    .part h2, .done h2 { margin: 0; }
    .two { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--s-3); }
    .del { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); margin-top: auto; padding-top: var(--s-3); border-top: 1px solid var(--line); font-size: var(--fs-sm); color: var(--muted); }
    /* Each line is as high as its words; what the card has more they share, so nothing is left empty under them. */
    .short { flex: 1; display: grid; margin: 0; padding: 0; list-style: none; }
    .short li + li { border-top: 1px solid var(--line); }
    .short button { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); width: 100%; height: 100%; min-height: var(--ctl-lg); padding: var(--s-2) var(--s-1); border: 0; background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
    .short button:hover { background: var(--brand-wash); }
    .short span { min-width: 0; overflow-wrap: anywhere; }
    .short app-icon { flex: none; color: var(--muted); }
    .k { display: block; font-size: var(--fs-sm); color: var(--muted); }
    .v { display: block; font-weight: 500; }
    .from { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); }
    .from .vfield { max-width: 100%; }
    .from select { min-width: 0; max-width: 20rem; text-overflow: ellipsis; }
    .self { align-self: flex-start; }
    .done { display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); }
    .done ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .done li { display: flex; flex-wrap: wrap; gap: 0 var(--s-3); }
    .done li a { flex: 0 1 12rem; font-weight: 500; color: var(--brand-700); }
    .done li span { flex: 1 1 16rem; overflow-wrap: anywhere; }
    /* In the place of the bar for unsaved changes, which is gone by then. */
    .offer { position: sticky; bottom: var(--s-3); z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid var(--brand-200); border-radius: var(--r-md); background: var(--white); box-shadow: 0 8px 24px rgb(15 23 42 / 0.08); font-size: var(--fs-sm); }
    .offer p { flex: 1 1 18rem; min-width: 0; }
    .offer .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); margin-left: auto; }
    @media (max-width: 1100px) { .two { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 720px) {
      /* The time stands beside the way back, above them. */
      .tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; order: 1; }
      .tabs > button { justify-content: center; white-space: normal; min-height: var(--ctl); }
      .tabs > :last-child:nth-child(odd) { grid-column: 1 / -1; }
      .tabs ~ app-as-of { margin-left: auto; }
    }
    /* On a phone the choices above the list stand two by two as well, so none is out of sight; the round button stays beside them. */
    @media (max-width: 480px) {
      .views { flex: 0 1 calc(100% - var(--ctl-sm) - var(--s-3)); display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin-right: 0; }
      .views > button { justify-content: center; padding-inline: var(--s-1); }
      .views > :last-child:nth-child(odd) { grid-column: 1 / -1; }
    }
    @media print { .offer { display: none; } }
  `,
})
export class RolesLive {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly el: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly titles = inject(Title);
  private readonly rolesApi = inject(RolesApi);
  private readonly perms = inject(AdminPermissionsApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly coord = inject(CoordinationApi);
  private readonly officeApi = inject(OfficeAccessApi);
  protected readonly behind = inject(RoleBehind);
  protected readonly giving = inject(RoleGiving);
  private readonly abort = new AbortController();
  protected readonly accessTab = tabByKey('access')!;
  protected readonly toList = { label: 'Roles', link: '/access/roles' };
  protected readonly tabs = TABS;

  // ── What was read ──
  readonly roles = signal<RoleRecord[]>([]);
  /** The built-in roles that were deleted: they can be put back (owner, 19 Dec 2026). */
  readonly deleted = signal<RoleRecord[]>([]);
  protected readonly deletedProblem = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  /** When the roles were last read. */
  protected readonly at = signal<string | null>(null);
  /** Why the ticks can't be shown: the list of pages needs View on Permissions (403), or it couldn't be read. */
  protected readonly sectionsProblem = signal<'denied' | 'failed' | ''>('');
  private readonly barangays = signal<readonly { id: string; name: string }[]>([]);
  protected readonly placeNames = computed(
    () => new Map([...this.draft.officeList(), ...this.barangays()].map((x) => [x.id, x.name] as const)),
  );
  private turn = 0;

  // ── What is open ──
  protected readonly openKey = signal('');
  protected readonly tab = signal<RoleTab>('details');
  /** The open section of the tick list. It stays open after a save (R36). */
  protected readonly openSection = signal('');
  readonly draft = new RoleDraft();
  readonly list = new RolesListState(
    () => this.roles(),
    () => this.deleted(),
  );
  protected readonly role = computed(() => this.roles().find((r) => r.key === this.openKey()) ?? null);
  protected readonly deletedRole = computed(() => this.deleted().find((r) => r.key === this.openKey()) ?? null);
  protected readonly changesOpen = signal(false);
  protected readonly deleting = signal(false);
  protected readonly saving = signal(false);
  /** A role is being put back. */
  protected readonly working = signal(false);
  /** Why the last save didn't go through, or what has to be looked at before the next one. */
  protected readonly problem = signal('');
  protected readonly problemBack = signal('');
  /** The last save got no answer and nobody knows yet whether it arrived. */
  private unsure = false;
  /** What became of the role deleted last, for the list. */
  protected readonly gone = signal<RoleGone | null>(null);
  /** The people chosen in "Give this role to", and whether that is open. */
  protected readonly chosen = signal<readonly string[]>([]);
  protected readonly giveOpen = signal(false);
  /** The role that is being given, or was last. */
  protected readonly givingKey = signal('');
  /** The role was just saved, said in a sentence: the people who hold it are offered what it gives now. '' otherwise. */
  protected readonly after = signal('');
  /** The open role as it was before each change since it was opened: what somebody has beyond these was given to them by hand. */
  protected readonly before = signal<readonly RoleRecord[]>([]);
  private last: RoleRecord | null = null;
  /** How far down the list was when a role was opened. */
  private place = 0;

  // ── Who may do what (the server's rules: Milagros-Backend access/admin.ts needGrant and needRevoke, on Permissions) ──
  private readonly viewingAs = computed(() => !!this.access.viewingAs());
  private readonly grants = computed(() => !this.viewingAs() && can(this.access.current(), 'access', 'Permissions', 'Grant'));
  private readonly revokes = computed(() => !this.viewingAs() && can(this.access.current(), 'access', 'Permissions', 'Revoke'));
  /** A role is for the whole municipality: somebody limited to some barangays gives roles and changes none (26 Dec 2026). */
  private readonly wholeTown = computed(() => this.access.current().superAdmin || this.access.current().scope === 'lgu');
  private readonly mayGive = computed(() => this.grants() && this.wholeTown());
  private readonly mayTake = computed(() => this.revokes() && this.wholeTown());
  /** Details, offices, contacts, a new role and putting one back need the right to give. */
  protected readonly mayChange = this.mayGive;
  /** Ticks can be put on or taken off, or both. */
  protected readonly editable = computed(() => this.mayGive() || this.mayTake());
  protected readonly lookOnly = computed(() => !this.viewingAs() && !this.editable());
  protected readonly toggleCheck = (on: boolean) => (on ? this.mayTake() : this.mayGive());
  protected readonly mayName = computed(() => canOpenSub(this.access.current(), 'access', 'admin-users'));
  /** Giving a role puts something on and may take something off, and the people come from Admin users. */
  protected readonly mayGiveTo = computed(() => this.grants() && this.revokes() && this.mayName());
  protected readonly mayLog = computed(() => canOpenSub(this.access.current(), 'access', 'audit-log'));
  protected readonly isSuperAdmin = computed(() => !!this.access.signedIn()?.superAdmin && !this.viewingAs());
  protected readonly mayDelete = computed(() => {
    const r = this.role();
    return !!r && this.mayTake() && (!r.holders.length || this.mayGiveTo());
  });
  /** Why this role can't be deleted by this person (R45); '' for someone who may only look. */
  protected readonly notDeleted = computed(() => {
    const n = this.role()?.holders.length ?? 0;
    if (!this.editable()) return '';
    if (!this.mayTake()) return 'Only someone who may also take access away can delete a role. Ask the Super Admin.';
    return `${people(n)} ${n === 1 ? 'holds' : 'hold'} it, so it can't be deleted yet. Ask the Super Admin to give them another role first.`;
  });

  // ── Leaving with something unsaved (R2) ──
  private readonly work = typedWork({
    read: () => ({
      details: this.draft.details(),
      ticks: this.draft.ticks().tabs,
      area: this.draft.area(),
      offices: this.draft.offices(),
      chosen: this.chosen(),
    }),
    write: (v) => {
      this.draft.details.set(v.details);
      this.draft.ticks.set({ scope: 'lgu', tabs: v.ticks });
      this.draft.area.set(v.area);
      this.draft.offices.set(v.offices);
      this.chosen.set(v.chosen);
      if (v.chosen.length) this.giveOpen.set(true);
    },
    saved: () => !this.draft.dirty() && !this.chosen().length,
    key: () => (this.openKey() ? 'role:' + this.openKey() : ''),
    ask: () =>
      this.draft.dirty()
        ? `What you changed on the role ${this.role()?.title ?? ''} isn’t saved. Leave it and discard the changes?`
        : `The role ${this.role()?.title ?? ''} isn’t given yet to the people you chose. Leave anyway?`,
  });
  /** What the route, the menu and signing out ask (`leaveTyped`). */
  readonly typed = {
    dirty: () => this.work.dirty() || this.giving.busy(),
    leave: () => {
      const goes = this.mayLeave();
      // The menu's own link had already taken the role out of the address.
      if (!goes) this.stay();
      return goes;
    },
    keep: () => this.work.keep(),
  };
  private mayLeave(): boolean {
    if (this.giving.busy()) {
      if (!confirm('The role is still being given. Leave and stop after the person it is at now?')) return false;
      this.giving.stop();
    }
    return this.work.leave();
  }
  /** The person stays: the address says again which role is open. */
  private stay() {
    const back = this.router.currentNavigation()?.trigger === 'popstate';
    setTimeout(() => {
      if ((this.route.snapshot.queryParamMap.get('id') ?? '') !== this.openKey()) this.writeAddress(!back);
    });
  }
  private writeAddress(replaceUrl: boolean) {
    const id = this.openKey();
    void this.router.navigate([], { queryParams: id ? { id, tab: this.tab() } : {}, replaceUrl });
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe((q) => this.follow(q.get('id') ?? '', q.get('tab') ?? '', q.get('give') === 'new'));
    // The open role was read or read again: under what is typed, never over it (R1, R31).
    effect(() => {
      const r = this.role();
      untracked(() => {
        this.remember(r);
        this.takeIn(r);
      });
    });
    // Whose offices and contacts differ is read when it is shown: on People, and after a save.
    const setup = computed(() => {
      const r = this.role();
      return r && this.mayName() && (this.tab() === 'people' || this.after())
        ? [r.key, r.version, r.holders.join(), this.given()].join('/')
        : '';
    });
    effect(() => {
      if (setup()) untracked(() => void this.behind.readSetup(this.role()!));
    });
    // Who has it is read again after every round of giving, also after "Try Ana again" and "Go on with the other 3".
    effect(() => {
      if (this.giving.rounds()) untracked(() => void this.readGiven());
    });
    void this.refresh();
  }

  /** The address says which role and which part of it is open (R29, R50). */
  private started = false;
  private follow(id: string, tab: string, give: boolean) {
    const was = this.openKey();
    if (id !== was) {
      if (this.started) {
        // The menu's own link: the shell asks, and then opens the page afresh.
        if (fromMenu(this.router) && this.typed.dirty()) return;
        if (!this.mayLeave()) return this.stay();
        if (!was && canScroll()) this.place = window.scrollY;
      }
      this.openKey.set(id);
      this.openSection.set('');
      this.changesOpen.set(false);
      this.deleting.set(false);
      this.after.set('');
      this.giveOpen.set(false);
      this.chosen.set([]);
      this.problem.set('');
      this.problemBack.set('');
      if (id) this.gone.set(null);
      this.openDraft(this.role());
      if (this.started) this.arrive(was);
    }
    this.tab.set(TABS.find((t) => t.key === tab)?.key ?? 'details');
    if (give) this.giveOpen.set(true);
    // After every change of the address the router puts the page's general name on the browser tab.
    if (this.started) setTimeout(() => this.titles.setTitle((this.role()?.title ?? 'Roles') + ' · Milagros Admin'));
    this.started = true;
  }
  /** A role opens at its top; back in the list it is where it was, at the role that was open. */
  private arrive(was: string) {
    setTimeout(() => {
      if (this.openKey()) {
        if (canScroll()) window.scrollTo({ top: 0 });
        this.focusTitle();
      } else {
        document.getElementById('role-' + was)?.focus({ preventScroll: true });
        if (canScroll()) window.scrollTo({ top: this.place });
      }
    });
  }
  private focusTitle() {
    setTimeout(() => {
      const h = this.el.querySelector('h1');
      if (!h) return;
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    });
  }
  protected setTab(t: RoleTab) {
    if (t === 'people') this.after.set('');
    this.tab.set(t);
    this.writeAddress(true);
  }

  // ── Reading ──
  async refresh() {
    if (this.sectionsProblem() !== 'denied') void this.readSections();
    if (this.mayName()) void this.behind.readEveryone();
    if (!this.draft.officeList().length) void this.readPlaces();
    await this.load();
  }
  private async load() {
    const turn = ++this.turn;
    this.loading.set(true);
    try {
      const [list, gone] = await Promise.all([
        this.rolesApi.list(this.abort.signal),
        this.rolesApi.removed(this.abort.signal).then(
          (r) => r.items.filter((x) => x.deleted_at),
          () => null,
        ),
      ]);
      if (turn !== this.turn) return;
      this.roles.set(list.items.map(tidyRole).sort(byTitle));
      if (gone) this.deleted.set(gone.map(tidyRole).sort(byTitle));
      this.deletedProblem.set(!gone);
      this.at.set(new Date().toISOString());
      this.error.set('');
    } catch (e) {
      if (turn === this.turn && !this.abort.signal.aborted)
        this.error.set(`The roles couldn't be read${this.at() ? ' again' : ''}. ${describeError(e)}${shownFrom(this.at())}`);
    } finally {
      if (turn === this.turn) this.loading.set(false);
    }
  }
  /** The pages and actions there are. Without View on Permissions the server refuses them: said once, not asked again. */
  protected async readSections() {
    this.sectionsProblem.set('');
    try {
      const c = await this.perms.catalog(this.abort.signal);
      this.draft.useCatalog(c);
    } catch (e) {
      if (!this.abort.signal.aborted && !this.draft.catalog())
        this.sectionsProblem.set(e instanceof ApiError && e.status === 403 ? 'denied' : 'failed');
    }
  }
  /** Offices from a list this person can read (live test, 19 Dec 2026: no refused read in the background), and barangays. */
  protected async readPlaces() {
    this.draft.officesRead.update((x) => (x === 'failed' ? 'reading' : x));
    const [offices, barangays] = await Promise.all([
      this.officeApi.officeChoices(this.access.current(), this.abort.signal).catch(() => null),
      this.coord.barangays(this.abort.signal).then(
        (b) => b.items,
        () => [],
      ),
    ]);
    this.draft.useOffices(offices);
    this.barangays.set(barangays);
  }
  /** The role as the server has it now; null when it isn't there any more. */
  private async look(key: string): Promise<RoleRecord | null> {
    const r = (await this.rolesApi.list(this.abort.signal)).items.find((x) => x.key === key);
    return r ? tidyRole(r) : null;
  }
  /** One role as it is now. A list that is on its way was read before it, so it doesn't count any more. */
  private put(r: RoleRecord): RoleRecord {
    const one = tidyRole(r);
    this.turn++;
    this.loading.set(false);
    this.roles.update((list) => [...list.filter((x) => x.key !== one.key), one].sort(byTitle));
    return one;
  }

  // ── The draft ──
  private openDraft(r: RoleRecord | null) {
    this.draft.open(r);
    this.work.settled();
    if (r && this.work.bringBack()) this.toasts.info('What you changed before is back. Check it, then save it.');
  }
  private remember(r: RoleRecord | null) {
    const was = this.last;
    this.last = r;
    if (!r || was?.key !== r.key) this.before.set([]);
    else if (was.version !== r.version) this.before.update((list) => [...list, was]);
  }
  private takeIn(r: RoleRecord | null) {
    const base = this.draft.base();
    if (!r) {
      if (base) this.openDraft(null);
      return;
    }
    if (base?.key !== r.key) return this.openDraft(r);
    if (base.version === r.version) return;
    if (!this.draft.dirty()) {
      this.draft.open(r);
      return this.work.settled();
    }
    const both = this.draft.rebase(r);
    if (!this.draft.dirty()) {
      this.problem.set('');
      return this.work.settled();
    }
    this.problem.set(
      'Someone else changed this role while you had it open. You see their version now, with your changes on top. ' +
        (both.length ? `You both changed ${listWords(both)}: check what stands there, then save.` : 'Save them again.'),
    );
  }
  protected readonly savedTicks = computed<GrantDraft>(() => ({ scope: 'lgu', tabs: this.draft.baseTabs() }));
  protected readonly officeNames = computed(() => this.draft.officeList().map((o) => o.name));
  protected readonly groupNames = computed(() => [...new Set(this.roles().map((r) => r.group))].filter(Boolean).sort());
  protected readonly others = computed(() => this.roles().filter((r) => r.key !== this.openKey() && opensSections(r.grant).length));
  protected readonly goneText = computed(() => someNames(this.draft.gone(), 6));
  protected copyFrom(key: string) {
    const from = this.roles().find((r) => r.key === key);
    if (from) this.draft.takeOver(from);
  }
  /** Said under the title while it is typed: two roles with one name can't be told apart (R12). */
  protected readonly titleWrong = computed(() =>
    this.draft.changedFields().includes('title')
      ? titleProblem(this.draft.details().title, this.roles(), this.deleted(), this.openKey())
      : '',
  );

  // ── What is shown of it ──
  protected readonly changed = changedHere;
  protected mark(r: RoleRecord) {
    return madeHere(r) ? 'Made here' : changedHere(r) ? 'Changed here' : '';
  }
  protected about(r: RoleRecord) {
    return [r.office || 'No office', r.level, r.scope === 'barangay' ? "Each person's own barangays" : 'Whole LGU'].join(' · ');
  }
  protected held(r: RoleRecord) {
    return r.holders.length ? 'Held by ' + people(r.holders.length) : 'Nobody holds it yet';
  }
  protected day(r: RoleRecord) {
    return r.deleted_at ? dateShort(r.deleted_at) : '';
  }
  protected readonly opens = computed(() => opensWithPages(this.draft.ticks().tabs));
  private readonly officesText = computed(() =>
    roleOfficesText(
      this.draft.offices(),
      this.draft.ticks().tabs,
      this.draft.details().office,
      (id) => this.placeNames().get(id) ?? 'an office',
      this.draft.officeList(),
    ),
  );
  private readonly contactsText = computed(() => {
    const d = this.draft.details();
    return roleContactsText(
      { key: this.openKey(), office: d.office, scope: d.scope, grant: this.draft.ticks().tabs, contacts: this.draft.area() },
      this.placeNames(),
    );
  });
  protected readonly everyContact = computed(() => givesEveryContact({ key: this.openKey() }));
  protected readonly money = computed(() => moneyWords({ key: this.openKey(), grant: this.draft.ticks().tabs }, this.roles()));
  /** What the role gives, each line leading to its tab (W41). */
  protected readonly inShort = computed<{ tab: RoleTab; label: string; text: string }[]>(() => {
    const holders = this.role()?.holders ?? [],
      names = holders.map((id) => this.behind.names().get(id) ?? '').filter(Boolean);
    return [
      { tab: 'access', label: 'What this role can do', text: this.opens() },
      { tab: 'offices', label: 'Offices', text: this.officesText() },
      { tab: 'contacts', label: 'Emergency contacts', text: this.contactsText() },
      {
        tab: 'people',
        label: 'People',
        text: !holders.length
          ? 'Nobody holds it yet'
          : names.length === holders.length
            ? someNames(names.sort(), 3)
            : people(holders.length),
      },
    ];
  });
  protected showChanges(open: boolean) {
    this.changesOpen.set(open);
    setTimeout(() => document.getElementById(open ? 'ch-h' : 'ch-open')?.focus());
  }

  // ── Not saved yet ──
  protected waitsIn(t: RoleTab): boolean {
    const d = this.draft;
    if (t === 'details') return d.changedFields().length > 0;
    if (t === 'access') return d.ticksChanged();
    if (t === 'offices') return d.officesChanged();
    if (t === 'contacts') return d.areaChanged() || d.contactTicksChanged();
    return this.chosen().length > 0;
  }
  protected readonly waiting = computed<WaitingPart[]>(() => {
    const d = this.draft,
      l = d.lines();
    return [
      { title: 'To give', lines: l.added },
      { title: 'To take away', lines: l.removed },
      { title: 'Details', lines: l.details },
      { title: 'Offices', lines: d.officesChanged() ? [this.officesText()] : [] },
      { title: 'Emergency contacts', lines: d.areaChanged() ? [this.contactsText()] : [] },
    ].filter((p) => p.lines.length);
  });
  /** Something that people get with the role: they are told what it means for the ones who hold it already (R19). */
  private readonly reaches = computed(() => {
    const d = this.draft;
    return (
      d.ticksChanged() || d.officesChanged() || d.areaChanged() || d.changedFields().some((k) => ['title', 'office', 'scope'].includes(k))
    );
  });
  protected readonly waits = computed(() => {
    const d = this.draft;
    if (!d.dirty()) return '';
    const l = d.lines(),
      n = this.role()?.holders.length ?? 0,
      parts = [
        l.added.length ? l.added.length + ' to give' : '',
        l.removed.length ? l.removed.length + ' to take away' : '',
        l.details.length ? 'Details' : '',
        d.officesChanged() ? 'Offices' : '',
        d.areaChanged() ? 'Emergency contacts' : '',
      ].filter(Boolean);
    return (parts.join(', ') || 'a change') + (n && this.reaches() ? '. ' + this.keepText(n) : '');
  });
  private keepText(n: number) {
    return n === 1 ? 'The person who holds it keeps what they have now' : `The ${people(n)} who hold it keep what they have now`;
  }
  /** Why it can't be saved as it is, in the words of the page. Only about what stands on the page (R10). */
  protected readonly off = computed(() => {
    const d = this.draft,
      v = d.details(),
      a = d.area();
    if (!d.dirty()) return '';
    if (!v.title.trim()) return 'Give the role a title.';
    if (this.titleWrong()) return this.titleWrong();
    if (d.seesContacts() && a && !a.lgu && !a.office_ids.length) return 'Tick at least one office under Emergency contacts.';
    const miss = officesMissing(d.offices(), d.ticks().tabs, v.office, d.officeList());
    if (miss?.why === 'list') return 'Choose at least one office under Offices.';
    if (miss?.why === 'own' && (d.officesChanged() || d.changedFields().includes('office')))
      return `“Its own office” gives nobody an office for ${miss.section}: choose another one under Offices, or an office from the list in Details.`;
    if (d.diff().added.length && !this.mayGive()) return 'You can take away here, not give. Ask the Super Admin to give something.';
    if (d.diff().removed.length && !this.mayTake()) return 'You can give here, not take away. Ask the Super Admin to take something away.';
    if ((d.changedFields().length || d.areaChanged() || d.officesChanged()) && !this.mayGive())
      return 'You can only take away here. Ask the Super Admin to change this.';
    return '';
  });
  protected discard() {
    if (this.waiting().length > 1 && !confirm('Discard all the changes to this role?')) return;
    this.openDraft(this.role());
    this.problem.set('');
    // The save nobody got an answer for may have arrived.
    if (this.unsure) void this.load();
    this.unsure = false;
    this.focusTitle();
  }

  // ── Saving ──
  async save() {
    const r = this.role();
    if (!r || this.saving() || !this.draft.dirty() || this.off()) return;
    const sent = this.draft.body(this.mayGive());
    this.saving.set(true);
    this.problem.set('');
    try {
      const saved = await this.rolesApi.update(r.key, sent);
      this.wasSaved({ ...r, ...saved, holders: saved.holders ?? r.holders });
    } catch (e) {
      if (!this.abort.signal.aborted) await this.notSaved(r, sent, e);
    } finally {
      this.saving.set(false);
    }
  }
  private wasSaved(now: RoleRecord) {
    const n = now.holders.length,
      reaches = this.reaches(),
      renamed = this.draft.changedFields().includes('title');
    this.draft.open(this.put(now));
    this.work.settled();
    this.problem.set('');
    this.unsure = false;
    const said = `Saved. Whoever gets the role ${now.title} from now on gets this.`;
    // Under People it stands already who has something else, with the button to give it: nothing is left for the next tab.
    // A save that reaches nobody (only the note) leaves what an earlier one asked and nobody answered yet.
    this.after.set((reaches ? n > 0 && this.tab() !== 'people' : !!this.after()) ? said : '');
    // The offer says it itself: a message in the corner would lie over the button that comes next (practice run, 26 Dec 2026).
    if (!this.offer()) this.toasts.success(`${said}${reaches && n ? ` ${this.keepText(n)}.` : ''}`);
    // A new title may reach the people who hold it (a newer server).
    if (renamed && this.mayName()) void this.behind.readEveryone();
    this.focusTitle();
  }
  /** Looked up before it is told: a lost answer may have been saved, and "somebody else" may have been this very save (R3). */
  private async notSaved(r: RoleRecord, sent: RoleBody, e: unknown) {
    const code = e instanceof ApiError ? e.code : '';
    if (!noAnswer(e) && !isStaleWrite(e) && code !== 'NOT_FOUND') {
      this.problem.set(
        code === 'DUPLICATE' ? 'There is already a role with this title. Choose another title, in Details.' : describeError(e, LABELS),
      );
      return;
    }
    const now = await this.look(r.key).catch(() => undefined);
    if (this.abort.signal.aborted) return;
    if (now === undefined) {
      this.unsure = true;
      this.problem.set(
        "We don't know if this was saved: no answer came back. Your changes are still here. Press Save role again: nothing is saved twice.",
      );
    } else if (!now) {
      this.toasts.error(`The role ${r.title} was deleted while you had it open, so nothing was saved.`);
      this.openDraft(null);
      void this.load();
    } else if (RoleDraft.holds(now, sent)) this.wasSaved(now);
    else if (now.version !== r.version) this.takeIn(this.put(now));
    else this.problem.set("This isn't saved yet: no answer came back. Your changes are still here, so press Save role again.");
  }

  // ── Its people ──
  /** Counts the rounds of giving, so what people have is read again after each. */
  private readonly given = signal(0);
  protected async give(list: GiveTo[]) {
    const r = this.role();
    if (!r || this.giving.busy()) return;
    this.givingKey.set(r.key);
    this.chosen.set([]);
    this.work.settled();
    this.after.set('');
    if (this.tab() !== 'people') this.setTab('people');
    await this.giving.start(r, list);
  }
  private async readGiven() {
    await Promise.all([this.load(), this.behind.readEveryone()]);
    this.given.update((n) => n + 1);
  }
  protected giveAgain(list: readonly Holder[]) {
    void this.give(list.map((h) => ({ id: h.id, name: h.name, had: this.openKey(), before: null })));
  }
  /**
   * After a save: the people who hold the role still have what it gave before. It is offered with their names, never done by
   * itself (the ruling of 18 Dec stays: without that press only new people get it). Whoever would lose something of their
   * own, or get back what was taken off for them, is chosen under People, and so is an account that is turned off. Whoever
   * covers the whole LGU needs barangays first when the role goes by barangay; those are set on their own page only.
   */
  protected readonly offer = computed(() => {
    const r = this.role(),
      b = this.behind;
    if (!r || !this.after() || !this.mayGiveTo() || this.tab() === 'people' || this.draft.dirty() || this.giving.busy()) return null;
    const nobody: readonly Holder[] = [],
      say = (text: string, { now = nobody, who = false, wait = false } = {}) => ({ text: `${this.after()} ${text}`, now, who, wait }),
      keep = this.keepText(r.holders.length) + '.';
    // Not a moment earlier: an office or a contact chosen for one of them has to be known first. No button either until then: the
    // one that gives it would take the place of "OK" under a finger that is on its way there.
    if (b.comparing() || (b.reading() && !b.everyone())) return say('Looking up who still has what it gave before…', { wait: true });
    if (b.unread())
      return say(`${keep} Their offices or emergency contacts couldn't be read: look under People before you give it to them.`, {
        who: true,
      });
    const all = b.holders(r, this.draft.officeList(), this.before()).filter((h) => h.can && !h.off);
    if (!all.length) return say(keep);
    const now = all.filter((h) => !h.own),
      bare = all.filter((h) => h.noBarangay),
      own = all.filter((h) => h.own && !h.less && !h.noBarangay),
      less = all.filter((h) => h.less),
      names = (list: readonly Holder[]) => someNames(list.map((h) => h.name)),
      still = (list: readonly Holder[]) => `${names(list)} still ${list.length === 1 ? 'has' : 'have'} what this role gave before`;
    return say(
      [
        now.length ? still(now) + '.' : '',
        bare.length
          ? `${still(bare)}, and would have no barangay if you give it to them. Choose their barangays first: press ${bare.length === 1 ? 'their' : 'each'} name under People.`
          : '',
        own.length ? still(own) + ', but would lose something of their own if you give it to them: choose under People.' : '',
        less.length
          ? `${names(less)} ${less.length === 1 ? 'has' : 'have'} less than this role gave before, and would get all of it: choose under People.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      { now, who: true },
    );
  });
  protected giveText(list: readonly Holder[]) {
    return list.length === 1 ? `Give it to ${list[0].name} now` : `Give it to those ${list.length} people now`;
  }

  // ── Delete, put back ──
  protected closeDelete(moved: boolean) {
    this.deleting.set(false);
    if (moved) void this.refresh();
  }
  protected wasDeleted(g: RoleGone) {
    this.deleting.set(false);
    this.toasts.success(
      `The role ${g.role.title} is deleted.` +
        (g.to && g.moved.length ? ' ' + this.movedText(g) : '') +
        (this.leftToDo(g).length ? ' What is left to do stands on this page.' : ''),
    );
    this.openDraft(null);
    this.chosen.set([]);
    this.turn++;
    this.roles.update((list) => list.filter((r) => r.key !== g.role.key));
    void this.router.navigate([], { queryParams: {}, replaceUrl: true }).then(() => {
      this.gone.set(g);
      setTimeout(() => document.getElementById('gone-h')?.focus());
    });
    void this.refresh();
  }
  protected movedText(g: RoleGone) {
    const names = g.moved.map((m) => m.name);
    return `${someNames(names)} ${names.length === 1 ? 'has' : 'have'} the role ${g.to!.title} now.`;
  }
  protected leftToDo(g: RoleGone) {
    return g.moved.filter((m) => m.words);
  }
  /** A deleted role comes back as it was, and opens (R52). */
  protected async putBack(d: RoleRecord) {
    if (this.working()) return;
    const same = sameTitleAs(d.title, this.roles());
    if (same) {
      this.problemBack.set(`There is a role named “${same.title}” now. Give that one another title first, then put this one back.`);
      return;
    }
    this.working.set(true);
    this.problemBack.set('');
    try {
      const back = await this.rolesApi.restore(d.key).catch(async (e: unknown) => {
        // No answer, or put back by somebody else already: it is there or it isn't.
        const now = noAnswer(e) || (e instanceof ApiError && e.code === 'NOT_FOUND') ? await this.look(d.key).catch(() => null) : null;
        if (now) return now;
        throw e;
      });
      this.put({ ...back, holders: back.holders ?? [] });
      this.deleted.update((list) => list.filter((x) => x.key !== d.key));
      this.gone.set(null);
      this.toasts.success(`The role ${back.title} is back.`);
      if (this.openKey() !== back.key) void this.router.navigate([], { queryParams: { id: back.key } });
      else this.focusTitle();
    } catch (e) {
      if (!this.abort.signal.aborted) this.problemBack.set(`${d.title} couldn't be put back. ${describeError(e)}`);
    } finally {
      this.working.set(false);
    }
  }
  /** A built-in role that was changed here, back to how it came (R18): only where the server can do it. */
  protected async backToBuiltIn(r: RoleRecord) {
    if (this.working()) return;
    this.working.set(true);
    try {
      const now = await this.rolesApi.reset(r.key, r.version).catch(async (e: unknown) => {
        const there = noAnswer(e) ? await this.look(r.key).catch(() => null) : null;
        if (there && !there.customized_at) return there;
        throw e;
      });
      const one = this.put({ ...now, holders: now.holders ?? r.holders });
      this.openDraft(one);
      this.changesOpen.set(false);
      const said = `The role ${one.title} is back to how it came.`;
      this.after.set(one.holders.length ? said : '');
      if (!this.offer()) this.toasts.success(said);
      this.focusTitle();
    } catch (e) {
      if (this.abort.signal.aborted) return;
      this.toasts.error(isStaleWrite(e) ? 'Someone else changed this role meanwhile. Look at it again first.' : describeError(e));
      if (isStaleWrite(e)) void this.load();
    } finally {
      this.working.set(false);
    }
  }
}
