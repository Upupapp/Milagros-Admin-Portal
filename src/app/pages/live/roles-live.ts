import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { AdminPermissionsApi, type PermissionCatalog } from '../../core/admin-permissions-api';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { contactActions } from '../../core/contacts-access';
import { roleContactsText } from './role-gives';
import { CoordinationApi } from '../../core/coordination-api';
import { displayLabel } from '../../core/display-text';
import { tabByKey } from '../../core/nav';
import { GrantDraft, catalogueUnknowns, permissionDiff, withoutUnknowns } from '../../core/permission-draft';
import { RolesApi, detailsOf, type RoleContacts, type RoleDetailsValue, type RoleOffices, type RoleRecord } from '../../core/roles-api';
import { StaffCreateApi } from '../../core/staff-create-api';
import { Toasts } from '../../core/toast';
import { Icon } from '../../core/ui';
import { PageFrame } from '../page-frame';
import { Pager } from '../pager';
import { GrantEditor, accessLines, withoutRepeats } from './grant-editor';
import { ConfirmDialog } from './live-bits';
import { RoleContactsEditor, RoleDetails, RoleOfficesEditor, roleOfficesReady, roleOfficesText } from './role-parts';
import { OfficeAccessApi } from '../../core/office-access-api';
import { setUpFromRole } from '../../core/office-fill';

type RoleTab = 'details' | 'access' | 'offices' | 'contacts' | 'people';
const TABS: { key: RoleTab; label: string }[] = [
  { key: 'details', label: 'Details' },
  { key: 'access', label: 'What it can do' },
  // Owner, 19 Dec 2026 (option A): whose records its people see in each Sakuna section, on the role.
  { key: 'offices', label: 'Offices' },
  { key: 'contacts', label: 'Emergency contacts' },
  { key: 'people', label: 'People' },
];
const LEVELS = ['All', 'Elected', 'Head', 'Staff'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sortedArea = (c: RoleContacts | null | undefined): RoleContacts | null =>
  c ? { lgu: c.lgu, office_ids: [...c.office_ids].sort(), barangay_ids: [...c.barangay_ids].sort() } : null;

/**
 * Access control › Roles (owner, 18 Dec 2026, option B): everything a role gives is set on the role. The list on the
 * left; the chosen role on the right with four tabs: Details, What it can do (pages and actions), Emergency contacts
 * (what they can do with contacts and which contacts) and People. One Save for all of it. A new role is made step by
 * step (`role-new.ts`). Changes reach people given the role from then on (owner's pick); people who hold it keep their
 * access until "Back to the role's access" on their page.
 */
@Component({
  selector: 'app-roles-live',
  imports: [PageFrame, RouterLink, Icon, Pager, GrantEditor, RoleDetails, RoleContactsEditor, RoleOfficesEditor, ConfirmDialog],
  template: `
    <app-page-frame [tab]="accessTab" active="roles" title="Roles" [live]="true" desc="What each role can open and do, whose records and which emergency contacts its people see.">
      @if (mayGive() && !viewingAs()) { <a inBanner class="btn light" routerLink="/access/roles/new"><app-icon name="plus" [size]="16" />New role</a> }
    </app-page-frame>
    @if (error()) { <p class="note bad" role="alert">{{ error() }} <button type="button" class="btn small" (click)="load()">Try again</button></p> }
    @if (loading() && !roles().length) { <p role="status">Reading the roles…</p> }
    <div class="split">
      <section class="card list" aria-labelledby="roles-h">
        <h2 id="roles-h" class="sr-only">Roles</h2>
        <div class="srch"><app-icon name="search" [size]="16" /><input type="search" placeholder="Search roles or offices" aria-label="Search roles or offices" [value]="query()" (input)="query.set($any($event.target).value); page.set(0)" /></div>
        <div class="segs" role="group" aria-label="Level">
          @for (l of levels; track l) { <button type="button" [class.on]="level() === l" [attr.aria-pressed]="level() === l" (click)="level.set(l); page.set(0)">{{ l }}</button> }
        </div>
        <ul class="rows">
          @for (r of shown(); track r.key) {
            <li [class.on]="r.key === picked()?.key">
              <button type="button" class="link" [attr.aria-pressed]="r.key === picked()?.key" (click)="pick(r.key)">
                <span class="txt"><span class="t">{{ r.title }}</span><span class="s">{{ subLine(r) }}</span></span>
                <span class="n" [attr.aria-label]="r.holders.length === 1 ? '1 person' : r.holders.length + ' people'"><app-icon name="user" [size]="14" />{{ r.holders.length }}</span>
              </button>
            </li>
          } @empty { <li class="none">No roles match.</li> }
        </ul>
        <div class="foot"><span class="muted">{{ filtered().length }} {{ filtered().length === 1 ? 'role' : 'roles' }}</span><app-pager [total]="filtered().length" [size]="pageSize" [(page)]="page" label="Pages of roles" /></div>
        <!-- Owner, 19 Dec 2026: deleted built-in roles can be put back as they were. -->
        @if (removed().length) {
          <details class="removed">
            <summary>Deleted built-in roles ({{ removed().length }})</summary>
            <ul>
              @for (r of removed(); track r.key) {
                <li><span>{{ r.title }}</span>@if (mayGive() && !viewingAs()) { <button type="button" class="btn small" [disabled]="saving()" (click)="restore(r)">Put back</button> }</li>
              }
            </ul>
          </details>
        }
      </section>

      @if (picked(); as r) {
        <section class="card det" aria-labelledby="role-h">
          <div class="hd">
            <div class="ttl">
              <h2 id="role-h">{{ r.title }}</h2>
              <p class="muted">{{ r.office || 'No office' }}, {{ !r.holders.length ? 'nobody holds it yet' : r.holders.length === 1 ? 'held by 1 person' : 'held by ' + r.holders.length + ' people' }}</p>
            </div>
            <span class="tag">{{ r.built_in === false ? 'Added here' : 'Built-in' }}</span>
            <span class="tag">{{ r.level }}</span>
            <span class="tag brand">{{ r.scope === 'barangay' ? "Each person's barangays" : 'Whole LGU' }}</span>
            @if (mayDelete(r)) { <button type="button" class="btn small danger" (click)="startDelete()"><app-icon name="trash" [size]="14" />Delete</button> }
          </div>
          <div class="tabs" role="tablist" aria-label="Parts of the role">
            @for (t of tabs; track t.key) {
              <button type="button" role="tab" [id]="'rt-' + t.key" [attr.aria-selected]="openTab() === t.key" [attr.aria-controls]="'rp-' + t.key" [class.on]="openTab() === t.key" (click)="setTab(t.key)">
                {{ t.label }}@if (t.key === 'people') { <span class="c">{{ r.holders.length }}</span> }@if (changedTab(t.key)) { <span class="dot" aria-label="changed"></span> }
              </button>
            }
          </div>
          <div class="panel" role="tabpanel" [id]="'rp-' + openTab()" [attr.aria-labelledby]="'rt-' + openTab()">
            @switch (openTab()) {
              @case ('details') {
                <app-role-details [(value)]="details" [locked]="!mayGive() || viewingAs() || saving()" [officeNames]="officeNames()" [groupNames]="groupNames()" />
                <dl class="gives" aria-label="What the role gives">
                  <div><dt>What it can do</dt><dd>{{ sectionsText() }}</dd><button type="button" class="btn small" (click)="setTab('access')">Change</button></div>
                  <div><dt>Offices</dt><dd>{{ officesText() }}</dd><button type="button" class="btn small" (click)="setTab('offices')">Change</button></div>
                  <div><dt>Emergency contacts</dt><dd>{{ contactsText() }}</dd><button type="button" class="btn small" (click)="setTab('contacts')">Change</button></div>
                </dl>
              }
              @case ('access') {
                @if (gone().length) { <p class="note info" role="status">No longer in the portal, so {{ gone().length === 1 ? 'it comes' : 'they come' }} off this role when you save: {{ gone().join(', ') }}.</p> }
                @if (catalog(); as c) {
                  @if (others().length && editable()) {
                    <label class="vfield copy"><span>Start from</span>
                      <select aria-label="Start from another role's access" (change)="copyFrom($any($event.target).value); $any($event.target).value = ''">
                        <option value="">Another role's access…</option>
                        @for (o of others(); track o.key) { <option [value]="o.key">{{ o.title }}</option> }
                      </select>
                    </label>
                  }
                  <app-grant-editor [catalog]="c" [(draft)]="draft" subject="this role" [(selected)]="open" [canToggle]="toggleCheck" [locked]="!editable() || saving()" />
                } @else if (catalogProblem() === 'denied') {
                  <p class="muted">{{ sectionsText() }}. Seeing each page and action needs View on Permissions.</p>
                } @else if (catalogProblem() === 'failed') { <p class="muted">The list of sections couldn't be read. <button type="button" class="btn small" (click)="load()">Try again</button></p> }
                @else { <p class="muted" role="status">Reading the list of sections…</p> }
              }
              @case ('offices') {
                <app-role-offices [(value)]="roleOffices" [tabs]="draft().tabs" [roleOffice]="details().office" [offices]="officeList()" [locked]="!mayGive() || viewingAs() || saving()" [accessLink]="true" (toAccess)="setTab('access')" />
              }
              @case ('contacts') {
                <app-role-contacts [(draft)]="draft" [(area)]="area" [barangayRole]="details().scope === 'barangay'" [canToggle]="toggleCheck" [locked]="!mayGive() || viewingAs() || saving()" />
              }
              @case ('people') {
                @if (!r.holders.length) { <p class="muted">Nobody holds this role yet.@if (mayOpenPeople()) { Give it in Admin users, or when creating an account.}</p> }
                @else {
                  <ul class="people">
                    @for (h of r.holders; track $index) { <li>@if (mayOpenPeople()) { <a [routerLink]="['/access/admin-users']" [queryParams]="{ person: holderId(h) }">{{ holderName(h) }}</a> } @else { {{ holderName(h) }} }</li> }
                  </ul>
                }
                <p class="hint">A change to this role reaches people given it from then on. To give someone who holds it the role's current access, open them and press Back to the role's access.</p>
              }
            }
          </div>
          @if (dirty()) {
            <div class="bar" role="region" aria-label="Unsaved changes">
              <span>Not saved: {{ changedParts().join(', ') }}.@if (blockReason(); as b) { <b class="warn">{{ b }}</b> }</span>
              <span class="sp"></span>
              <button type="button" class="btn" [disabled]="saving()" (click)="discard()">Discard</button>
              <button type="button" class="btn primary" [disabled]="!canSave()" (click)="save()">{{ saving() ? 'Saving…' : 'Save role' }}</button>
            </div>
          }
        </section>
      } @else if (!loading() && roles().length) {
        <section class="card det"><p class="muted">Choose a role to see and change what it gives.</p></section>
      }
    </div>
    @if (deleting() && picked(); as r) {
      <app-confirm-dialog [title]="'Delete the role ' + r.title + '?'" [confirmLabel]="r.holders.length ? 'Move them and delete' : 'Delete role'" [danger]="true" [busy]="saving()" [disabled]="!!r.holders.length && !moveTo()" (confirm)="remove(r)" (cancel)="deleting.set(false)">
        <!-- Owner, 19 Dec 2026: any role can be deleted, built-in ones too. Its people move to another role first. -->
        @if (r.holders.length) {
          <p>{{ r.holders.length === 1 ? '1 person holds it' : r.holders.length + ' people hold it' }}. Choose the role they get instead: they get what it can do, its offices and its emergency contacts.</p>
          <label class="field">Give them<select [value]="moveTo()" (change)="moveTo.set($any($event.target).value)"><option value="">Choose a role</option>@for (o of otherRoles(); track o.key) { <option [value]="o.key">{{ o.title }}</option> }</select></label>
        } @else {
          <p>Nobody holds it.</p>
        }
        <p class="muted">{{ r.built_in === false ? 'It is removed from the list of roles.' : 'A built-in role can be put back later from Deleted built-in roles, under the list.' }} The Audit log keeps a record.</p>
      </app-confirm-dialog>
    }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-4);min-width:0}
    .split{display:grid;grid-template-columns:minmax(260px,340px) minmax(0,1fr);gap:var(--s-4);align-items:start}
    @media (max-width:1000px){.split{grid-template-columns:minmax(0,1fr)}}
    .list{display:flex;flex-direction:column;gap:var(--s-3)}
    .removed{border-top:1px solid var(--line);padding-top:var(--s-2);font-size:var(--fs-sm)}
    .field{display:flex;flex-direction:column;gap:var(--s-1);font-size:var(--fs-sm);color:var(--text)}
    .field select{min-height:var(--ctl);padding:0 var(--s-3);border:1px solid var(--muted);border-radius:var(--r-md);background:var(--white);color:var(--ink);font:inherit;font-size:var(--fs-md)}
    .removed summary{cursor:pointer;color:var(--brand-700);font-weight:500}
    .removed ul{list-style:none;margin:var(--s-2) 0 0;padding:0;display:flex;flex-direction:column;gap:var(--s-1)}
    .removed li{display:flex;align-items:center;justify-content:space-between;gap:var(--s-2)}
    .srch{display:flex;align-items:center;gap:var(--s-2);min-height:var(--ctl);padding:0 var(--s-3);border:1px solid var(--line-strong, var(--muted));border-radius:var(--r-md);color:var(--muted)}
    .srch input{flex:1;min-width:0;border:0;outline:0;font:inherit;background:none;color:var(--ink)}
    .segs{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--s-1);padding:var(--s-1);border-radius:var(--r-md);background:var(--slate-50)}
    .segs button{min-height:var(--ctl-sm);border:0;border-radius:var(--r-sm);background:none;font:inherit;font-size:var(--fs-sm);color:var(--slate);cursor:pointer}
    .segs button.on{background:var(--brand);color:var(--white);font-weight:500}
    .rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s-1)}
    .rows li{border:1px solid transparent;border-radius:var(--r-md)}
    .rows li:hover{background:var(--brand-wash)}
    .rows li.on{border-color:var(--brand-200);background:var(--brand-wash)}
    .rows .link{width:100%;display:flex;align-items:center;gap:var(--s-2);padding:var(--s-2) var(--s-3);border:0;border-radius:var(--r-md);background:none;font:inherit;text-align:left;cursor:pointer;color:var(--ink)}
    .rows .txt{flex:1;min-width:0;display:flex;flex-direction:column}
    .rows .t{font-weight:500}
    .rows li.on .t{color:var(--brand-700)}
    .rows .s{font-size:var(--fs-sm);color:var(--muted);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rows .n{display:inline-flex;align-items:center;gap:var(--s-1);font-size:var(--fs-sm);color:var(--muted)}
    .rows .none{padding:var(--s-2) var(--s-3);color:var(--muted)}
    .foot{display:flex;align-items:center;gap:var(--s-2)}
    .muted{color:var(--muted);margin:0}
    .det{display:flex;flex-direction:column;gap:var(--s-4);min-width:0}
    .hd{display:flex;align-items:center;flex-wrap:wrap;gap:var(--s-2)}
    .ttl{flex:1;min-width:0}
    .ttl h2{margin:0}
    .ttl .muted{font-size:var(--fs-sm)}
    .tag{display:inline-flex;align-items:center;min-height:var(--s-6);padding:0 var(--s-2);border-radius:var(--r-pill);background:var(--slate-50);color:var(--slate);font-size:var(--fs-xs)}
    .tag.brand{background:var(--brand-50);color:var(--brand-700)}
    .tabs{display:flex;gap:var(--s-1);border-bottom:1px solid var(--line);overflow-x:auto}
    .tabs button{position:relative;display:inline-flex;align-items:center;gap:var(--s-2);min-height:var(--ctl);padding:0 var(--s-3);border:0;border-bottom:2px solid transparent;margin-bottom:-1px;background:none;font:inherit;color:var(--slate);cursor:pointer;white-space:nowrap}
    .tabs button.on{color:var(--brand-700);border-bottom-color:var(--brand);font-weight:500}
    .tabs .c{min-width:var(--s-5);padding:0 var(--s-1);border-radius:var(--r-pill);background:var(--slate-50);font-size:var(--fs-xs);text-align:center}
    .tabs .dot{width:var(--s-2);height:var(--s-2);border-radius:var(--r-pill);background:var(--gold, var(--brand))}
    .panel{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .copy{align-self:flex-start}
    dl.gives{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2);margin:0}
    dl.gives div{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;align-content:center;gap:var(--s-1) var(--s-3);padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-wash)}
    dl.gives dt{grid-column:1;font-size:var(--fs-sm);color:var(--muted)}
    dl.gives dd{grid-column:1;margin:0;font-weight:500}
    dl.gives .btn{grid-column:2;grid-row:1/3}
    /* No empty slot (owner, 11 Dec 2026): a last tile alone in its row takes the whole row. */
    dl.gives div:last-child:nth-child(odd){grid-column:1/-1}
    @media (max-width:800px){dl.gives{grid-template-columns:minmax(0,1fr)}}
    .people{margin:0;padding-left:var(--s-5);display:flex;flex-direction:column;gap:var(--s-1)}
    .people a{color:var(--brand-700);font-weight:500}
    .hint{margin:0;font-size:var(--fs-sm);color:var(--muted)}
    .bar{position:sticky;bottom:var(--s-3);z-index:2;display:flex;align-items:center;flex-wrap:wrap;gap:var(--s-2);padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--white);border:1px solid var(--brand-200);box-shadow:0 8px 24px rgb(15 23 42 / 0.08);font-size:var(--fs-sm)}
    .bar .sp{flex:1}
    .bar .warn{display:block;color:var(--gold-800);font-weight:500}`,
  ],
})
export class RolesLive {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rolesApi = inject(RolesApi);
  private readonly api = inject(ApiClient);
  private readonly perms = inject(AdminPermissionsApi);
  private readonly createApi = inject(StaffCreateApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly coord = inject(CoordinationApi);
  readonly accessTab = tabByKey('access')!;
  /** Owner, 19 Dec 2026: Offices shows on every role, as New role always has the step. */
  protected readonly tabs = TABS;
  protected readonly openTab = computed<RoleTab>(() => this.tab());
  protected readonly levels = LEVELS;
  protected readonly pageSize = 10;
  readonly roles = signal<RoleRecord[]>([]);
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly names = signal<Map<string, string>>(new Map());
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly deleting = signal(false);
  readonly error = signal('');
  readonly query = signal('');
  readonly level = signal<(typeof LEVELS)[number]>('All');
  readonly page = signal(0);
  readonly pickedKey = signal(this.route.snapshot.queryParamMap.get('id') ?? '');
  readonly tab = signal<RoleTab>((TABS.find((t) => t.key === this.route.snapshot.queryParamMap.get('tab'))?.key ?? 'details') as RoleTab);
  /** The open section in What it can do. */
  readonly open = signal('');
  readonly details = signal<RoleDetailsValue>(detailsOf({} as RoleRecord));
  readonly draft = signal<GrantDraft>({ scope: 'lgu', tabs: {} });
  readonly area = signal<RoleContacts | null>(null);
  /** Owner, 19 Dec 2026 (option A): the role's offices, per Sakuna section. */
  readonly roleOffices = signal<RoleOffices | null>(null);
  readonly officeList = signal<{ id: string; name: string }[]>([]);
  private readonly officeApi = inject(OfficeAccessApi);
  readonly officesText = computed(() =>
    roleOfficesText(
      this.roleOffices(),
      this.draft().tabs,
      this.details().office,
      (id) => this.officeList().find((o) => o.id === id)?.name ?? 'an office',
    ),
  );
  private readonly officesChanged = computed(() => {
    const r = this.picked();
    return !!r && !same(r.offices ?? null, this.roleOffices());
  });
  readonly gone = signal<string[]>([]);
  private abort = new AbortController();

  readonly viewingAs = computed(() => !!this.access.viewingAs());
  /**
   * The server checks Grant and Revoke on Permissions for every change to a role (Milagros-Backend access/admin.ts
   * `needGrant`/`needRevoke` in createRole, updateRole, deleteRole and restoreRole), not on Roles.
   */
  readonly mayGive = computed(() => can(this.access.current(), 'access', 'Permissions', 'Grant'));
  readonly mayTake = computed(() => can(this.access.current(), 'access', 'Permissions', 'Revoke'));
  /** A role's People open in Admin users only for someone who can open it. */
  readonly mayOpenPeople = computed(() => canOpenSub(this.access.current(), 'access', 'admin-users'));
  /** Why "What it can do" is not shown: the list of sections needs View on Permissions (403), or it couldn't be read. */
  readonly catalogProblem = signal<'denied' | 'failed' | ''>('');
  readonly editable = computed(() => !this.viewingAs() && (this.mayGive() || this.mayTake()));
  readonly toggleCheck = (on: boolean) => !this.viewingAs() && (on ? this.mayTake() : this.mayGive());

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase(),
      l = this.level();
    // An office's short name works too ("mdrrmo" finds the Municipal Disaster Risk Reduction Management Office's roles).
    const initials = (office: string) =>
      office
        .split(/[^A-Za-z]+/)
        .filter((w) => w && !['of', 'and', 'the', 'for'].includes(w.toLowerCase()))
        .map((w) => w[0])
        .join('')
        .toLowerCase();
    return this.roles().filter(
      (r) =>
        (l === 'All' || r.level === l) &&
        (!q ||
          r.title.toLowerCase().includes(q) ||
          (r.office ?? '').toLowerCase().includes(q) ||
          (q.length > 2 && initials(r.office ?? '') === q)),
    );
  });
  readonly shown = computed(() => this.filtered().slice(this.page() * this.pageSize, (this.page() + 1) * this.pageSize));
  readonly picked = computed(() => this.roles().find((r) => r.key === this.pickedKey()) ?? null);
  /** Office suggestions in Details: the office list first, then any other office a role already names. */
  readonly officeNames = computed(() =>
    [
      ...new Set([
        ...this.officeList().map((o) => o.name),
        ...this.roles()
          .map((r) => r.office)
          .filter((o): o is string => !!o),
      ]),
    ].sort(),
  );

  readonly groupNames = computed(() =>
    [
      ...new Set(
        this.roles()
          .map((r) => r.group)
          .filter(Boolean),
      ),
    ].sort(),
  );
  /** Office and barangay names, for saying which contacts a role gives. */
  private readonly placeNames = signal<Map<string, string>>(new Map());
  readonly sectionsText = computed(() => {
    const c = this.catalog(),
      t = this.draft().tabs;
    // Without the list of sections (no View on Permissions), the sections are named as the sidebar names them.
    const tabs: { key: string; label: string }[] = c?.tabs ?? Object.keys(t).map((key) => ({ key, label: tabByKey(key)?.label ?? key }));
    const parts = tabs
      .filter((x) => t[x.key])
      .map((x) => `${displayLabel(x.label)} (${t[x.key].subs.length} ${t[x.key].subs.length === 1 ? 'page' : 'pages'})`);
    return parts.length ? parts.join(', ') : 'Nothing yet';
  });
  /** The same words as wherever a role is given (RoleGives). */
  readonly contactsText = computed(() =>
    roleContactsText(
      { office: this.details().office, scope: this.details().scope, grant: this.draft().tabs, contacts: this.area() },
      this.placeNames(),
    ),
  );
  readonly others = computed(() => this.roles().filter((r) => r.key !== this.pickedKey() && Object.keys(r.grant ?? {}).length));

  private readonly grantDiff = computed(() => {
    const r = this.picked();
    return r ? permissionDiff({ scope: 'lgu', tabs: r.grant ?? {} }, this.draft()) : { added: [], removed: [] };
  });
  private readonly detailsChanged = computed(() => {
    const r = this.picked();
    return !!r && !same(detailsOf(r), this.details());
  });
  private readonly grantChanged = computed(() => this.grantDiff().added.length + this.grantDiff().removed.length > 0);
  private readonly areaChanged = computed(() => {
    const r = this.picked();
    return !!r && !same(sortedArea(r.contacts), sortedArea(this.area()));
  });
  /** Which tabs have unsaved changes: the contact actions live in the role's access too, so both tabs show them. */
  private readonly contactsActionsChanged = computed(() => {
    const r = this.picked();
    return !!r && !same(contactActions(r.grant), contactActions(this.draft().tabs));
  });
  readonly dirty = computed(() => this.detailsChanged() || this.grantChanged() || this.areaChanged() || this.officesChanged());
  readonly changedParts = computed(() => {
    const out: string[] = [];
    if (this.detailsChanged()) out.push('Details');
    const g = this.grantDiff();
    if (this.grantChanged()) {
      const lines = withoutRepeats([...accessLines(g.added, this.catalog()), ...accessLines(g.removed, this.catalog())]);
      out.push('What it can do (' + lines.length + (lines.length === 1 ? ' change)' : ' changes)'));
    }
    // In the order of the tabs, by their names (owner, 19 Dec 2026).
    if (this.officesChanged()) out.push('Offices');
    if (this.areaChanged() || this.contactsActionsChanged()) out.push('Emergency contacts');
    return out;
  });
  readonly blockReason = computed(() => {
    const d = this.details();
    if (!d.title.trim()) return 'Give the role a title.';
    const a = this.area();
    if (a && !a.lgu && !a.office_ids.length) return 'Tick at least one office under Emergency contacts.';
    if (!roleOfficesReady(this.roleOffices())) return 'Choose at least one office under Offices.';
    if (!roleOfficesReady(this.roleOffices(), d.office) && this.officesChanged())
      return 'Give the role an office in Details, or choose another option than "Its own office" under Offices.';
    if (this.grantDiff().added.length && !this.mayGive()) return 'Giving access needs the Grant action on Permissions.';
    if (this.grantDiff().removed.length && !this.mayTake()) return 'Taking access away needs the Revoke action on Permissions.';
    if ((this.detailsChanged() || this.areaChanged() || this.officesChanged()) && !this.mayGive())
      return 'Changing a role needs the Grant action on Permissions.';
    return '';
  });
  readonly canSave = computed(() => this.dirty() && !this.saving() && !this.viewingAs() && !this.blockReason());

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
    // The chosen role's values become the drafts whenever another role is chosen or the role is read again.
    effect(() => {
      const r = this.picked();
      untracked(() => this.reset(r));
    });
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    this.catalogProblem.set('');
    try {
      const [list, catalog] = await Promise.all([
        this.rolesApi.list(this.abort.signal),
        // The list of sections needs View on Permissions (GET /staff/access/catalog): a 403 is said once, not retried.
        this.perms.catalog(this.abort.signal).catch((e: unknown) => {
          this.catalogProblem.set(e instanceof ApiError && e.status === 403 ? 'denied' : 'failed');
          return null;
        }),
      ]);
      this.catalog.set(catalog);
      this.roles.set([...list.items].sort((a, b) => a.title.localeCompare(b.title)));
      if (!this.picked() && this.filtered().length) this.pickedKey.set(this.pickedKey() || this.filtered()[0].key);
      this.pageTo(this.pickedKey());
      void this.readNames();
      void this.readPlaces();
      void this.readRemoved();
      void this.officeApi
        .offices(this.abort.signal)
        .then((list) => this.officeList.set([...list].sort((a, b) => a.name.localeCompare(b.name))))
        .catch(() => undefined);
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }
  private async readNames() {
    if (!this.mayOpenPeople()) return;
    try {
      const r = await this.api.get<{ items: { person_id: string; name: string }[] }>('/staff/users', {
        query: { limit: 500 },
        signal: this.abort.signal,
      });
      this.names.set(new Map(r.items.map((u) => [u.person_id, u.name])));
    } catch {
      /* Without Admin users the People tab shows ids. */
    }
  }
  /**
   * Office names from a list this person can read (no refused Coordination directory read in the background, live test
   * 19 Dec 2026) and barangay names; a list that can't be read leaves only its own places unnamed.
   */
  private async readPlaces() {
    const [offices, barangays] = await Promise.all([
      this.officeApi.officeChoices(this.access.current(), this.abort.signal).catch(() => []),
      this.coord
        .barangays(this.abort.signal)
        .then((b) => b.items)
        .catch(() => []),
    ]);
    this.placeNames.set(new Map([...offices, ...barangays].map((x) => [x.id, x.name] as const)));
  }
  private pageTo(key: string) {
    const i = this.filtered().findIndex((r) => r.key === key);
    if (i >= 0) this.page.set(Math.floor(i / this.pageSize));
  }
  private reset(r: RoleRecord | null) {
    if (!r) return;
    this.details.set(detailsOf(r));
    let d: GrantDraft = { scope: 'lgu', tabs: structuredClone(r.grant ?? {}) };
    const c = this.catalog(),
      stale = c ? catalogueUnknowns(d, c) : [];
    this.gone.set(
      withoutRepeats(stale.map((a) => accessLines([a], c, () => false)[0] ?? a)).map((x) => x.replace(' (no longer in the portal)', '')),
    );
    if (c && stale.length) d = withoutUnknowns(d, c);
    this.draft.set(d);
    this.area.set(sortedArea(r.contacts));
    this.roleOffices.set(r.offices ? structuredClone(r.offices) : null);
    this.open.set('');
  }
  /** A holder is a person id (an older server sent { name }). */
  protected holderId(h: unknown) {
    return typeof h === 'string' ? h : String((h as { person_id?: string })?.person_id ?? '');
  }
  protected holderName(h: unknown) {
    return typeof h === 'string' ? (this.names().get(h) ?? 'A staff member') : String((h as { name?: string })?.name ?? 'A staff member');
  }
  protected subLine(r: RoleRecord) {
    return [r.office, r.level].filter(Boolean).join(', ');
  }
  protected changedTab(t: RoleTab) {
    if (t === 'details') return this.detailsChanged();
    if (t === 'access') return this.grantChanged();
    if (t === 'contacts') return this.areaChanged() || this.contactsActionsChanged();
    if (t === 'offices') return this.officesChanged();
    return false;
  }
  protected pick(key: string) {
    if (key === this.pickedKey()) return;
    if (this.dirty()) {
      this.toasts.info('Save or discard the changes to ' + this.picked()!.title + ' first.');
      return;
    }
    this.pickedKey.set(key);
    void this.router.navigate([], { queryParams: { id: key, tab: this.tab() }, replaceUrl: true });
  }
  protected setTab(t: RoleTab) {
    this.tab.set(t);
    void this.router.navigate([], { queryParams: { id: this.pickedKey(), tab: t }, replaceUrl: true });
  }
  /**
   * Owner, 19 Dec 2026: any role, built-in too; its people move to another role first. Moving them reads each person
   * (Admin users) and gives them the role (apply-role: Grant and Revoke), so that needs Admin users and Grant as well.
   */
  protected mayDelete(r: RoleRecord) {
    return this.mayTake() && !this.viewingAs() && (!r.holders.length || (this.mayGive() && this.mayOpenPeople()));
  }
  protected readonly moveTo = signal('');
  protected readonly otherRoles = computed(() => this.roles().filter((x) => x.key !== this.picked()?.key));
  protected startDelete() {
    this.moveTo.set('');
    this.deleting.set(true);
  }
  readonly removed = signal<RoleRecord[]>([]);
  private async readRemoved() {
    try {
      const r = await this.rolesApi.removed(this.abort.signal);
      this.removed.set([...r.items].sort((a, b) => a.title.localeCompare(b.title)));
    } catch {
      this.removed.set([]);
    }
  }
  async restore(r: RoleRecord) {
    this.saving.set(true);
    try {
      const back = await this.rolesApi.restore(r.key);
      this.removed.update((list) => list.filter((x) => x.key !== r.key));
      this.roles.update((list) => [...list, back].sort((a, b) => a.title.localeCompare(b.title)));
      // The role put back opens on the right (owner, 19 Dec 2026: no empty panel after a change).
      this.openAfterChange(back.key);
      this.toasts.success(`The role ${r.title} is back.`);
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
  /** After a delete or a put back: open that role, else the first one the list shows (clearing a search that now hides all). */
  private openAfterChange(key = '') {
    if (!key && !this.filtered().length) this.query.set('');
    const next = key || this.filtered()[0]?.key || '';
    if (next) this.pick(next);
    else this.pickedKey.set('');
  }
  protected copyFrom(key: string) {
    const from = this.roles().find((r) => r.key === key);
    if (!from) return;
    this.draft.set({ scope: 'lgu', tabs: structuredClone(from.grant ?? {}) });
    if (from.contacts) this.area.set(sortedArea(from.contacts));
    if (from.offices) this.roleOffices.set(structuredClone(from.offices));
    this.open.set('');
  }
  /** Set when the server says someone else changed the role: Discard then reads their version. */
  private readonly conflict = signal(false);
  discard() {
    if (this.conflict()) {
      this.conflict.set(false);
      this.error.set('');
      void this.load();
      return;
    }
    this.reset(this.picked());
  }
  async save() {
    const r = this.picked();
    if (!r || !this.canSave()) return;
    const d = this.details();
    const body: Parameters<RolesApi['update']>[1] = {};
    if (this.detailsChanged()) {
      body.title = d.title.trim();
      body.office = d.office.trim();
      body.group = d.group.trim();
      body.level = d.level;
      body.scope = d.scope;
      body.basis = d.basis.trim();
      body.note = d.note.trim() || null;
    }
    if (this.grantChanged()) body.grant = this.draft().tabs;
    if (this.areaChanged()) body.contacts = this.area();
    if (this.officesChanged()) body.offices = this.roleOffices();
    if (r.version) body.expected_version = r.version;
    this.saving.set(true);
    this.error.set('');
    try {
      const saved = await this.rolesApi.update(r.key, body);
      const merged = { ...r, ...saved, holders: saved.holders ?? r.holders };
      this.roles.update((list) => list.map((x) => (x.key === r.key ? merged : x)).sort((a, b) => a.title.localeCompare(b.title)));
      this.reset(merged);
      const n = merged.holders.length;
      this.toasts.success(
        `Saved. Anyone given the role ${merged.title} from now on gets this.` +
          (n === 1
            ? ' The person who holds it keeps their access; see People.'
            : n
              ? ` The ${n} people who hold it keep their access; see People.`
              : ''),
      );
    } catch (e) {
      const conflict = e instanceof ApiError && e.code === 'VERSION_CONFLICT';
      this.conflict.set(conflict);
      this.error.set(
        conflict
          ? 'Someone else changed this role while you had it open. Press Discard to see their version, then make your change again.'
          : describeError(e, { contacts: 'Emergency contacts', offices: 'Offices', title: 'Title' }),
      );
    } finally {
      this.saving.set(false);
    }
  }
  async remove(r: RoleRecord) {
    this.saving.set(true);
    try {
      // Its people get the chosen role first (the server refuses to delete a role someone holds).
      const target = this.moveTo(),
        to = this.roles().find((x) => x.key === target);
      const me = this.access.signedIn();
      for (const h of r.holders) {
        const id = this.holderId(h);
        const person = await this.createApi.current(id);
        const given = await this.createApi.applyRole(id, target, person.version);
        // The same as giving the role in Admin users (owner, 19 Dec 2026): their offices and contacts become the new role's.
        if (to)
          await setUpFromRole(
            { offices: this.officeApi, coord: this.coord },
            { personId: given.person_id, tabs: given.person?.tabs ?? {}, scope: given.scope },
            to,
            !!me?.superAdmin && !this.viewingAs(),
          );
      }
      const fresh = r.holders.length ? await this.rolesApi.get(r.key) : r;
      await this.rolesApi.remove(r.key, fresh.version);
      if (r.built_in !== false) void this.readRemoved();
      if (r.holders.length) void this.load();
      this.deleting.set(false);
      this.roles.update((list) => list.filter((x) => x.key !== r.key));
      this.openAfterChange();
      this.toasts.success(`The role ${r.title} is deleted.`);
    } catch (e) {
      this.deleting.set(false);
      this.error.set(describeError(e));
    } finally {
      this.saving.set(false);
    }
  }
}
