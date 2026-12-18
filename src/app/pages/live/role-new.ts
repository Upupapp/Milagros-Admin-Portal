import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccessService, can } from '../../core/access';
import { AdminPermissionsApi, type PermissionCatalog } from '../../core/admin-permissions-api';
import { describeError } from '../../core/api-client';
import { CoordinationApi } from '../../core/coordination-api';
import { contactActionWords, contactActions } from '../../core/contacts-access';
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
      <section class="card"><h2>You can't make roles</h2><p>Making a role needs the Grant action on Roles, from your own account.</p></section>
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
          } @else { <p class="muted">Reading the list of sections…</p> }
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
          <dl class="sum">
            <div><dt>Name</dt><dd>{{ details().title || 'Not given yet' }}</dd></div>
            <div><dt>Office</dt><dd>{{ details().office || 'None' }}</dd></div>
            <div><dt>Level and group</dt><dd>{{ details().level }}{{ details().group ? ', ' + details().group : '' }}</dd></div>
            <div><dt>Barangays</dt><dd>{{ details().scope === 'barangay' ? "Each person's own barangays" : 'Whole LGU' }}</dd></div>
            <div class="wide"><dt>What it can do</dt><dd>{{ sectionsText() }}</dd></div>
            <div class="wide"><dt>Offices</dt><dd>{{ officesText() }}</dd></div>
            <div><dt>With emergency contacts</dt><dd>{{ contactsText() }}</dd></div>
            <div><dt>Which contacts</dt><dd>{{ areaText() }}</dd></div>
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
    dl.sum{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s-2);margin:0}
    dl.sum div{padding:var(--s-2) var(--s-3);border-radius:var(--r-md);background:var(--brand-wash)}
    dl.sum .wide{grid-column:1/-1}
    dl.sum dt{font-size:var(--fs-sm);color:var(--muted)}
    dl.sum dd{margin:0;font-weight:500}
    @media (max-width:700px){dl.sum{grid-template-columns:minmax(0,1fr)}}`,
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
  readonly mayGive = computed(() => can(this.access.current(), 'access', 'Roles', 'Grant'));
  readonly officeNames = computed(() =>
    [
      ...new Set(
        this.roles()
          .map((r) => r.office)
          .filter(Boolean),
      ),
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
  readonly contactsText = computed(() => contactActionWords(contactActions(this.draft().tabs)));
  readonly areaText = computed(() => {
    const a = this.area();
    if (!contactActions(this.draft().tabs).includes('View')) return "Doesn't apply";
    if (!a) return "Not set: the role's office";
    if (a.lgu) return 'All contacts';
    const n = this.names();
    const offices = a.office_ids.map((id) => n.get(id) ?? id).join(', ') || 'No office';
    const brgys = a.barangay_ids.length
      ? ' in ' + a.barangay_ids.map((id) => n.get(id) ?? id).join(', ')
      : this.details().scope === 'barangay'
        ? " in each person's own barangays"
        : ', every barangay';
    return offices + brgys;
  });
  /** Leaving Details needs a title that no other role has. */
  readonly leave = async (forward: boolean) => {
    if (!forward) return true;
    // What is still needed is said beside Next (pagerNote), so it goes away as soon as it is fixed.
    return !!this.details().title.trim() && !this.titleTaken();
  };

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
    void this.officeApi
      .offices(this.abort.signal)
      .then((list) => this.officeList.set([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => undefined);
  }
  private async load() {
    try {
      const [list, catalog] = await Promise.all([
        this.rolesApi.list(this.abort.signal),
        this.perms.catalog(this.abort.signal).catch(() => null),
      ]);
      this.roles.set([...list.items].sort((a, b) => a.title.localeCompare(b.title)));
      this.catalog.set(catalog);
    } catch (e) {
      this.error.set(describeError(e));
    }
    try {
      const [ctx, b] = await Promise.all([this.coord.context(this.abort.signal), this.coord.barangays(this.abort.signal)]);
      this.names.set(new Map([...(ctx.choices?.offices ?? []), ...b.items].map((x) => [x.id, x.name] as const)));
    } catch {
      /* The review then names offices by id. */
    }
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
