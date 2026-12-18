import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AccessService, can, type TabGrant } from '../../core/access';
import { AdminPermissionsApi, type PermissionCatalog } from '../../core/admin-permissions-api';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { displayLabel } from '../../core/display-text';
import { tabByKey } from '../../core/nav';
import { GrantDraft, catalogueUnknowns, permissionDiff, withoutUnknowns } from '../../core/permission-draft';
import { Toasts } from '../../core/toast';
import { PageFrame } from '../page-frame';
import { GrantEditor, accessLines } from './grant-editor';

interface Role {
  key: string;
  title: string;
  office: string;
  scope: 'lgu' | 'barangay';
  grant: Record<string, TabGrant>;
  holders: string[];
  version?: number;
}

/**
 * Roles › a role › What this role can do (owner, 18 Dec 2026: "the roles should carry it"). A role's sections, pages
 * and actions, set once with the same editor as a person's, so a new admin user only needs a role. Saving changes the
 * role (`PATCH /staff/roles/:key`); people who hold it already keep their access until they are given the role again
 * (owner's pick: only new people get it), which their page offers as "Back to the role's access".
 */
@Component({
  selector: 'app-role-access',
  imports: [PageFrame, GrantEditor],
  template: `
    <app-page-frame [tab]="tab" active="roles" title="What this role can do" [live]="true" [backTo]="back()"
      [desc]="role() ? role()!.title + ': the sections, pages and actions it gives. Anyone given this role starts with exactly this.' : 'The sections, pages and actions a role gives.'" />
    @if (error()) { <p class="note bad" role="alert">{{ error() }}</p> }
    @if (notice()) { <p class="did-note" role="status">{{ notice() }}</p> }
    @if (loading()) { <p role="status">Reading the role…</p> }
    @if (role(); as r) {
      @if (catalog(); as c) {
        @if (viewingAs()) { <p class="note warn">You're seeing the portal as someone else. Go back to your own view to change a role.</p> }
        @if (gone().length) { <p class="note info" role="status">No longer in the portal, so {{ gone().length === 1 ? 'it comes' : 'they come' }} off this role when you save: {{ gone().join(', ') }}.</p> }
        <section class="card stack">
          <div class="head">
            <h2>1. What this role can do</h2>
            @if (others().length && editable()) {
              <label class="vfield copy"><span>Start from</span>
                <select aria-label="Start from another role's access" (change)="copyFrom($any($event.target).value); $any($event.target).value = ''">
                  <option value="">Another role's access…</option>
                  @for (o of others(); track o.key) { <option [value]="o.key">{{ o.title }}</option> }
                </select>
              </label>
            }
          </div>
          <app-grant-editor [catalog]="c" [(draft)]="draft" subject="this role" [canToggle]="toggleCheck" [locked]="!editable() || saving()" />
        </section>
        <section class="card stack">
          <h2>2. Review and save</h2>
          @if (!dirty()) { <p class="muted">No changes yet.</p> }
          @else {
            <p>{{ added().length }} to give · {{ removed().length }} to take away. Everything else stays as it is.</p>
            <div class="change-list">
              @if (added().length) { <h3>Give access</h3><ul>@for (a of added(); track a) { <li>{{ a }}</li> }</ul> }
              @if (removed().length) { <h3>Take access away</h3><ul>@for (a of removed(); track a) { <li>{{ a }}</li> }</ul> }
            </div>
          }
          <p class="hint">{{ holdersText() }}</p>
          @if (!mayGive() && added().length) { <p class="note warn">Giving access needs the Grant action on Roles.</p> }
          @if (!mayTake() && removed().length) { <p class="note warn">Taking access away needs the Revoke action on Roles.</p> }
          <div class="wrap">
            <button type="button" class="btn primary" [disabled]="!canSave()" (click)="save()">{{ saving() ? 'Saving…' : 'Save' }}</button>
            <button type="button" class="btn" [disabled]="!dirty() || saving()" (click)="discard()">Discard changes</button>
          </div>
        </section>
      } @else if (!loading()) {
        <section class="card"><h2>The list of sections couldn't be read</h2><button type="button" class="btn" (click)="load()">Try again</button></section>
      }
    }
  `,
  styles: [
    `:host{display:flex;flex-direction:column;gap:var(--s-3);min-width:0}
    .head{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);flex-wrap:wrap}
    .copy select{min-width:0}
    .wrap{display:flex;flex-wrap:wrap;gap:var(--s-2)}
    .change-list{max-height:20rem;overflow:auto}
    .change-list h3{margin:var(--s-2) 0 var(--s-1);font-size:var(--fs-sm);font-weight:500;color:var(--muted)}
    .change-list ul{margin:0;padding-left:var(--s-5)}
    .hint{margin:0;font-size:var(--fs-sm);color:var(--muted)}`,
  ],
})
export class RoleAccessPage {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiClient);
  private readonly perms = inject(AdminPermissionsApi);
  private readonly access = inject(AccessService);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  readonly tab = tabByKey('access')!;
  readonly key = this.route.snapshot.queryParamMap.get('role') ?? '';
  readonly role = signal<Role | null>(null);
  readonly roles = signal<Role[]>([]);
  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly draft = signal<GrantDraft>({ scope: 'lgu', tabs: {} });
  readonly gone = signal<string[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private abort = new AbortController();

  readonly back = computed(() => {
    const r = this.role();
    return r ? { label: r.title, link: '/access/roles', query: { id: r.key } } : { label: 'Roles', link: '/access/roles' };
  });
  readonly viewingAs = computed(() => !!this.access.viewingAs());
  readonly mayGive = computed(() => can(this.access.current(), 'access', 'Roles', 'Grant'));
  readonly mayTake = computed(() => can(this.access.current(), 'access', 'Roles', 'Revoke'));
  readonly editable = computed(() => !this.viewingAs() && (this.mayGive() || this.mayTake()));
  readonly toggleCheck = (on: boolean) => !this.viewingAs() && (on ? this.mayTake() : this.mayGive());
  readonly others = computed(() => this.roles().filter((r) => r.key !== this.key && Object.keys(r.grant ?? {}).length));
  private readonly diff = computed(() => {
    const r = this.role();
    return r ? permissionDiff({ scope: 'lgu', tabs: r.grant }, this.draft()) : { added: [], removed: [] };
  });
  readonly added = computed(() => accessLines(this.diff().added, this.catalog()));
  readonly removed = computed(() => accessLines(this.diff().removed, this.catalog()));
  readonly dirty = computed(() => this.diff().added.length + this.diff().removed.length > 0);
  readonly canSave = computed(
    () =>
      this.dirty() &&
      !this.saving() &&
      !this.viewingAs() &&
      (!this.diff().added.length || this.mayGive()) &&
      (!this.diff().removed.length || this.mayTake()),
  );
  readonly holdersText = computed(() => {
    const n = this.role()?.holders.length ?? 0;
    if (!n) return 'Nobody holds this role yet. Anyone given it from now on starts with this access.';
    return (
      (n === 1 ? 'The 1 person who holds this role keeps' : `The ${n} people who hold this role keep`) +
      " their access as it is. To give one of them this access, open them in Admin users and press Back to the role's access."
    );
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const [role, list, catalog] = await Promise.all([
        this.api.get<Role>('/staff/roles/' + encodeURIComponent(this.key), { signal: this.abort.signal }),
        this.api.get<{ items: Role[] }>('/staff/roles', { signal: this.abort.signal }).catch(() => ({ items: [] as Role[] })),
        this.perms.catalog(this.abort.signal).catch(() => null),
      ]);
      this.roles.set(list.items);
      this.catalog.set(catalog);
      this.apply(role);
    } catch (e) {
      this.error.set(e instanceof ApiError && e.status === 404 ? 'That role is not in the list of roles.' : describeError(e));
    } finally {
      this.loading.set(false);
    }
  }
  private apply(role: Role) {
    this.role.set(role);
    let d: GrantDraft = { scope: 'lgu', tabs: structuredClone(role.grant ?? {}) };
    const c = this.catalog(),
      stale = c ? catalogueUnknowns(d, c) : [];
    this.gone.set(stale.map((a) => this.goneText(a)));
    if (c && stale.length) d = withoutUnknowns(d, c);
    this.draft.set(d);
  }
  /** "Start from" another role: copies its sections into the draft; nothing is saved until Save. */
  copyFrom(key: string) {
    const o = this.roles().find((r) => r.key === key);
    if (!o || !this.editable()) return;
    const c = this.catalog();
    const d: GrantDraft = { scope: 'lgu', tabs: structuredClone(o.grant ?? {}) };
    this.draft.set(c ? withoutUnknowns(d, c) : d);
    this.notice.set(`Copied the access of ${o.title}. Change anything you need, then save.`);
  }
  discard() {
    const r = this.role();
    if (r) this.apply(r);
    this.notice.set('');
  }
  async save() {
    const r = this.role();
    if (!r || !this.canSave()) return;
    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const saved = await this.api.patch<Role>('/staff/roles/' + encodeURIComponent(r.key), {
        grant: this.draft().tabs,
        ...(r.version ? { expected_version: r.version } : {}),
      });
      this.apply(saved);
      const done = `Saved. Anyone given the role ${saved.title} from now on gets this access.`;
      this.notice.set(done);
      this.toasts.success(done);
      // Back to the role, as an edit form does after Save; its "What this role can do" shows the new access.
      const b = this.back();
      if (b) void this.router.navigate([b.link], { queryParams: b.query });
    } catch (e) {
      this.error.set(
        e instanceof ApiError && e.code === 'VERSION_CONFLICT'
          ? 'Someone else changed this role while you had it open. Discard your changes to see theirs, then try again.'
          : describeError(e),
      );
    } finally {
      this.saving.set(false);
    }
  }
  private label(tab: string) {
    return displayLabel(this.catalog()?.tabs.find((t) => t.key === tab)?.label ?? tabByKey(tab)?.label ?? tab);
  }
  private goneText(atom: string) {
    const [kind, key = '', ...rest] = atom.split(':');
    if (kind === 'tab') return this.label(key);
    if (kind === 'action') rest.pop();
    return this.label(key) + ' › ' + displayLabel(rest.join(':'));
  }
}
