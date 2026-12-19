import { ViewChild, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { AdminPermissionsApi, type PermissionCatalog } from '../../core/admin-permissions-api';
import { ApiError, describeError } from '../../core/api-client';
import { CoordinationApi } from '../../core/coordination-api';
import { roleContactsText } from './role-gives';
import { displayLabel } from '../../core/display-text';
import { tabByKey } from '../../core/nav';
import type { GrantDraft } from '../../core/permission-draft';
import { RolesApi, emptyDetails, type RoleContacts, type RoleDetailsValue, type RoleOffices, type RoleRecord } from '../../core/roles-api';
import { Toasts } from '../../core/toast';
import { PageFrame } from '../page-frame';
import { PageParts } from '../page-parts';
import { GrantEditor } from './grant-editor';
import { RoleContactsEditor, RoleDetails, RoleOfficesEditor, roleOfficesFull, roleOfficesReady, roleOfficesText } from './role-parts';
import { OfficeAccessApi } from '../../core/office-access-api';

/**
 * Access control › Roles › New role (owner, 18 Dec 2026, option B): a role is made in steps, Details, What it can do,
 * Offices (owner, 19 Dec 2026, option A), Emergency contacts and Review, so nothing it gives is left out, and nothing is
 * created until the last step.
 * Afterwards the role opens on Roles, where the same parts are tabs.
 */
@Component({
  selector: 'app-role-new',
  imports: [PageFrame, PageParts, RouterLink, GrantEditor, RoleDetails, RoleContactsEditor, RoleOfficesEditor],
  template: `
    <app-page-frame [tab]="accessTab" active="roles" title="New role" [live]="true" [backTo]="{ label: 'Roles', link: '/access/roles' }"
      desc="Name it, choose what it can do, whose records and which emergency contacts its people see, then create it." />
    @if (!mayGive() || viewingAs()) {
      <section class="card"><h2>You can't make roles</h2><p>Making a role needs the Grant action on Permissions, from your own account.</p></section>
    } @else {
      @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
      <app-page-parts label="New role steps" [wide]="true" [leave]="leave">
        <section class="card stack">
          <h2>Details</h2>
          <app-role-details [(value)]="details" [locked]="saving()" [officeNames]="officeNames()" [groupNames]="groupNames()" />
        </section>
        <section class="card stack">
          <h2>What it can do</h2>
          @if (roles().length) {
            <label class="vfield copy"><span>Start from</span>
              <select aria-label="Start from another role's access" (change)="copyFrom($any($event.target).value); $any($event.target).value = ''">
                <option value="">Another role's access…</option>
                @for (o of roles(); track o.key) { <option [value]="o.key">{{ o.title }}</option> }
              </select>
            </label>
          }
          @if (catalog(); as c) {
            <app-grant-editor [catalog]="c" [(draft)]="draft" subject="this role" [(selected)]="open" [locked]="saving()" />
          } @else if (catalogProblem()) { <p class="muted">{{ catalogProblem() }} <button type="button" class="btn small" (click)="loadCatalog()">Try again</button></p> }
          @else { <p class="muted" role="status">Reading the list of sections…</p> }
        </section>
        <section class="card stack">
          <h2>Offices</h2>
          <app-role-offices [(value)]="roleOffices" [tabs]="draft().tabs" [roleOffice]="details().office" [offices]="officeList()" [locked]="saving()" />
        </section>
        <section class="card stack">
          <h2>Emergency contacts</h2>
          <app-role-contacts [(draft)]="draft" [(area)]="area" [barangayRole]="details().scope === 'barangay'" [locked]="saving()" />
        </section>
        <section class="card stack">
          <h2>Review</h2>
          <!-- The same parts as the role's own page, each with Change to go back to its step (owner, 19 Dec 2026). -->
          <dl class="sum">
            <div><dt>Details</dt><dd>{{ detailsText() }}</dd><button type="button" class="btn small" (click)="toStep('Details')">Change</button></div>
            <div><dt>What it can do</dt><dd>{{ sectionsText() }}</dd><button type="button" class="btn small" (click)="toStep('What it can do')">Change</button></div>
            <div><dt>Offices</dt><dd>{{ officesText() }}</dd><button type="button" class="btn small" (click)="toStep('Offices')">Change</button></div>
            <div><dt>Emergency contacts</dt><dd>{{ contactsText() }}</dd><button type="button" class="btn small" (click)="toStep('Emergency contacts')">Change</button></div>
          </dl>
          <p class="hint">Nobody has it yet. Give it in Admin users, or when creating an account; they start with exactly this.</p>
        </section>
        <a pagerFirst class="btn" routerLink="/access/roles">Cancel</a>
        <button pagerLast type="button" class="btn primary" [disabled]="!canCreate() || saving()" (click)="create()">{{ saving() ? 'Creating…' : 'Create role' }}</button>
        <span pagerNote>@if (missing(); as m) { {{ m }} }</span>
      </app-page-parts>
    }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-4);min-width:0}
    .copy{align-self:flex-start}
    .muted,.hint{margin:0;color:var(--muted);font-size:var(--fs-sm)}
    dl.sum{display:flex;flex-direction:column;gap:var(--s-2);margin:0}
    dl.sum div{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:var(--s-3);padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-wash)}
    dl.sum dt{grid-column:1;font-size:var(--fs-sm);color:var(--muted)}
    dl.sum dd{grid-column:1;margin:0;font-weight:500;overflow-wrap:anywhere}
    dl.sum .btn{grid-column:2;grid-row:1/span 2}`,
  ],
})
export class RoleNew {
  private readonly router = inject(Router);
  private readonly rolesApi = inject(RolesApi);
  private readonly officeApi = inject(OfficeAccessApi);
  private readonly perms = inject(AdminPermissionsApi);
  private readonly coord = inject(CoordinationApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  readonly accessTab = tabByKey('access')!;
  readonly roles = signal<RoleRecord[]>([]);
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly details = signal<RoleDetailsValue>(emptyDetails());
  readonly draft = signal<GrantDraft>({ scope: 'lgu', tabs: {} });
  readonly area = signal<RoleContacts | null>(null);
  /** Owner, 19 Dec 2026 (option A): whose records its people see, per Sakuna section. */
  readonly roleOffices = signal<RoleOffices | null>(null);
  readonly officeList = signal<{ id: string; name: string }[]>([]);
  /** "Records clerk, Municipal Health Office, Staff in Health, whole LGU". */
  readonly detailsText = computed(() => {
    const d = this.details();
    return [
      d.title.trim() || 'No title yet',
      d.office.trim() || 'no office',
      d.level + (d.group.trim() ? ' in ' + d.group.trim() : ''),
      d.scope === 'barangay' ? "each person's own barangays" : 'whole LGU',
    ].join(', ');
  });
  @ViewChild(PageParts) private parts?: PageParts;
  protected toStep(label: string) {
    this.parts?.show(label);
  }
  readonly officesText = computed(() =>
    roleOfficesText(
      this.roleOffices(),
      this.draft().tabs,
      this.details().office,
      (id) => this.officeList().find((o) => o.id === id)?.name ?? 'an office',
    ),
  );
  readonly open = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  private readonly names = signal<Map<string, string>>(new Map());
  private abort = new AbortController();

  readonly viewingAs = computed(() => !!this.access.viewingAs());
  /** The server makes a role only for Grant on Permissions (Milagros-Backend access/admin.ts `createRole`). */
  readonly mayGive = computed(() => can(this.access.current(), 'access', 'Permissions', 'Grant'));
  /** Why the list of sections is missing, in words ('' while it is read or once it is there). */
  readonly catalogProblem = signal('');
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
  readonly titleTaken = computed(() => {
    const t = this.details().title.trim().toLowerCase();
    return !!t && this.roles().some((r) => r.title.trim().toLowerCase() === t);
  });
  readonly missing = computed(() => {
    if (!this.details().title.trim()) return 'Still needed: a title, in Details.';
    if (this.titleTaken()) return 'A role with this title already exists.';
    const a = this.area();
    if (a && !a.lgu && !a.office_ids.length) return 'Still needed: at least one office, in Emergency contacts.';
    if (!roleOfficesReady(this.roleOffices())) return 'Still needed: at least one office, in Offices.';
    if (!roleOfficesReady(this.roleOffices(), this.details().office))
      return 'Still needed: an office for the role in Details, or another choice than "Its own office" in Offices.';
    return '';
  });
  readonly canCreate = computed(() => !this.missing());
  readonly sectionsText = computed(() => {
    const c = this.catalog(),
      t = this.draft().tabs;
    const parts = (c?.tabs ?? [])
      .filter((x) => t[x.key])
      .map((x) => `${displayLabel(x.label)} (${t[x.key].subs.length} ${t[x.key].subs.length === 1 ? 'page' : 'pages'})`);
    return parts.length ? parts.join(', ') : 'Nothing yet';
  });
  /** The same words as wherever a role is given (RoleGives). */
  readonly contactsText = computed(() =>
    roleContactsText(
      { office: this.details().office, scope: this.details().scope, grant: this.draft().tabs, contacts: this.area() },
      this.names(),
    ),
  );
  /**
   * Next stays on a step until what it needs is there (owner, 19 Dec 2026: every step, not only Details): a title no other
   * role has, at least one office where "Offices I choose" is picked, and at least one office for ticked contacts.
   * What is still needed is said beside Next (pagerNote), so it goes away as soon as it is fixed.
   */
  readonly leave = async (forward: boolean, from = '') => {
    if (!forward) return true;
    if (!this.details().title.trim() || this.titleTaken()) return false;
    if (from.startsWith('Offices') && !roleOfficesReady(this.roleOffices(), this.details().office)) return false;
    const a = this.area();
    if (from.startsWith('Emergency contacts') && a && !a.lgu && !a.office_ids.length) return false;
    return true;
  };

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
    void this.officeApi
      .offices(this.abort.signal)
      .then((list) => this.officeList.set([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => undefined);
  }
  /** The list of sections (GET /staff/access/catalog); a failure is said, with Try again, instead of reading forever. */
  async loadCatalog() {
    this.catalogProblem.set('');
    try {
      this.catalog.set(await this.perms.catalog(this.abort.signal));
    } catch (e) {
      this.catalogProblem.set(
        e instanceof ApiError && e.status === 403
          ? 'The list of sections needs View on Permissions.'
          : "The list of sections couldn't be read. " + describeError(e),
      );
    }
  }
  private async load() {
    void this.loadCatalog();
    try {
      const list = await this.rolesApi.list(this.abort.signal);
      this.roles.set([...list.items].sort((a, b) => a.title.localeCompare(b.title)));
    } catch (e) {
      this.error.set(describeError(e));
    }
    // Office names from a list this person can read (no refused Coordination directory read, live test 19 Dec 2026);
    // a list that can't be read leaves only its own places unnamed in the review.
    const [offices, barangays] = await Promise.all([
      this.officeApi.officeChoices(this.access.current(), this.abort.signal).catch(() => []),
      this.coord
        .barangays(this.abort.signal)
        .then((b) => b.items)
        .catch(() => []),
    ]);
    this.names.set(new Map([...offices, ...barangays].map((x) => [x.id, x.name] as const)));
  }
  protected copyFrom(key: string) {
    const from = this.roles().find((r) => r.key === key);
    if (!from) return;
    this.draft.set({ scope: 'lgu', tabs: structuredClone(from.grant ?? {}) });
    if (from.contacts) this.area.set(structuredClone(from.contacts));
    if (from.offices) this.roleOffices.set(structuredClone(from.offices));
    this.open.set('');
  }
  async create() {
    if (!this.canCreate() || this.saving()) return;
    const d = this.details();
    this.saving.set(true);
    this.error.set('');
    try {
      const made = await this.rolesApi.create({
        title: d.title.trim(),
        office: d.office.trim(),
        group: d.group.trim(),
        level: d.level,
        scope: d.scope,
        basis: d.basis.trim(),
        note: d.note.trim() || null,
        grant: this.draft().tabs,
        contacts: this.area(),
        offices: roleOfficesFull(this.roleOffices(), this.draft().tabs, d.office),
      });
      this.toasts.success(`The role ${made.title} is made. Give it in Admin users, or when creating an account.`);
      void this.router.navigate(['/access/roles'], { queryParams: { id: made.key, tab: 'details' } });
    } catch (e) {
      this.error.set(describeError(e, { title: 'Title', contacts: 'Emergency contacts', offices: 'Offices', key: 'Title' }));
    } finally {
      this.saving.set(false);
    }
  }
}
