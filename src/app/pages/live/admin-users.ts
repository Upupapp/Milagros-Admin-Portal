import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { BARANGAYS } from '../../core/barangays';
import { tabByKey } from '../../core/nav';
import { PageFrame } from '../page-frame';
import { ConfirmDialog, FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { toneOf } from '../../core/status';
import { Icon } from '../../core/ui';

type Scope = 'lgu' | string[];
export interface AdminUser {
  id: string;
  person_id: string;
  name: string;
  email: string;
  role: string;
  role_key: string | null;
  super_admin: boolean;
  scope: Scope;
  tab_count: number;
  disabled_at: string | null;
  version: number;
  person?: { tabs: Record<string, { subs: string[]; items: Record<string, string[]> }> };
}
interface RoleOpt {
  key: string;
  title: string;
  scope: 'lgu' | 'barangay';
}
type Act = { kind: 'role' } | { kind: 'scope' } | { kind: 'disable' } | { kind: 'enable' } | { kind: 'delete' };

const scopeText = (s: Scope) => (s === 'lgu' ? 'Whole LGU' : s.length ? 'Brgy. ' + s.join(', ') : 'No barangays chosen');
/** The fields shown for a person, for the Updated tags after a conflict. */
const WATCH: (keyof AdminUser)[] = ['name', 'role', 'scope', 'tab_count', 'disabled_at'];
function userChanges(a: AdminUser, b: AdminUser): Set<string> {
  return new Set(WATCH.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) as string[]);
}

/**
 * Access control › Admin users (API mode): `GET /staff/users?include=access` (cursor paging), apply a role
 * (`POST /:id/apply-role`), change the barangays (`PUT /:id/grants {scope, tabs}` with the tabs unchanged), turn an
 * account off or on (`PATCH {disabled}`) and delete it. Every write sends `expected_version`; a 409 reloads the person
 * and shows the yellow warning with Updated tags. Nobody changes their own access and the Super Admin is locked.
 */
@Component({
  selector: 'app-live-admin-users',
  imports: [PageFrame, ListState, ConfirmDialog, RouterLink, Icon],
  template: `
    <app-page-frame [tab]="tab" active="admin-users" title="Admin users" desc="Who can sign in to the portal." [live]="true" />
    @if(mayCreate()){<a class="btn primary create" routerLink="/access/admin-users/create"><app-icon name="plus" [size]="16" />Create staff account</a>}
    @if (notice()) { <div class="notice ok" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <div class="split">
      <section class="card" aria-labelledby="au-h">
        <div class="head"><h2 id="au-h" class="sr-only">Admin users</h2><span class="muted">{{ items().length }}{{ next() ? '+' : '' }} {{ items().length === 1 ? 'person' : 'people' }}</span></div>
        <app-list-state [loading]="loading() && !items().length" [error]="error()" [count]="items().length" what="admin users" empty="No admin users yet." (retry)="load()" />
        @if (items().length) {
          <div class="tablewrap"><table><caption class="sr-only">Admin users</caption>
            <thead><tr><th>Name</th><th>Role</th><th>Barangays</th><th>Tabs</th><th>Status</th></tr></thead>
            <tbody>
              @for (u of items(); track u.id) {
                <tr [class.picked]="u.id === picked()?.id">
                  <td><button type="button" class="link" (click)="pick(u)" [attr.aria-pressed]="u.id === picked()?.id">{{ u.name }}</button><div class="muted small">{{ u.email }}</div></td>
                  <td>{{ u.role }}@if (upd(u, 'role')) { <span class="pill tone-gold upd">Updated</span> }</td>
                  <td>{{ scope(u.scope) }}@if (upd(u, 'scope')) { <span class="pill tone-gold upd">Updated</span> }</td>
                  <td class="nowrap">{{ u.super_admin ? 'All' : u.tab_count }}</td>
                  <td class="nowrap"><span [class]="'pill tone-' + tone(u.disabled_at ? 'Turned off' : 'Active')">{{ u.disabled_at ? 'Turned off' : 'Active' }}</span>@if (upd(u, 'disabled_at')) { <span class="pill tone-gold upd">Updated</span> }</td>
                </tr>
              }
            </tbody>
          </table></div>
          @if (next()) { <button type="button" class="btn small more" [disabled]="loading()" (click)="load(next())">{{ loading() ? 'Loading…' : 'Show more people' }}</button> }
        }
      </section>
      <!-- Redesign A (owner's pick, 16 Dec 2026): one page per staff member. Everything they can do is listed in one place,
           each with what they have now and one Change button; the account actions (turn off, delete) are set apart at the foot. -->
      <aside class="card side" aria-label="Selected person">
        @if (picked(); as u) {
          <div class="who"><span class="av" aria-hidden="true">{{ initials(u.name) }}</span><div class="wn"><h2>{{ u.name }}</h2><p>{{ u.email }}</p></div><span [class]="'pill tone-' + tone(u.disabled_at ? 'Turned off' : 'Active')">{{ u.disabled_at ? 'Turned off' : 'Active' }}</span></div>
          @if (lockReason(u); as why) { <p class="muted">{{ why }}</p> }
          @if (!lockReason(u) && !may('Grant') && !may('Revoke')) { <p class="muted">Changing people needs the Grant or Revoke action on Admin users.</p> }
          <ul class="acc" [attr.aria-label]="'What ' + u.name + ' can do'">
            <li><div class="av2"><span class="lbl">Role</span><b>{{ u.role }}</b>@if (upd(u, 'role')) { <span class="pill tone-gold upd">Updated</span> }</div>@if (!lockReason(u) && may('Grant')) { <button type="button" class="btn small" [attr.aria-label]="'Change the role of ' + u.name" (click)="start({ kind: 'role' })">Change</button> }</li>
            <li><div class="av2"><span class="lbl">Barangays</span><b>{{ scope(u.scope) }}</b>@if (upd(u, 'scope')) { <span class="pill tone-gold upd">Updated</span> }</div>@if (!lockReason(u) && may('Grant')) { <button type="button" class="btn small" [attr.aria-label]="'Change the barangays of ' + u.name" (click)="start({ kind: 'scope' })">Change</button> }</li>
            <li><div class="av2"><span class="lbl">Pages they can open</span><b>{{ access(u) }}</b>@if (upd(u, 'tab_count')) { <span class="pill tone-gold upd">Updated</span> }<span class="hint">Comes with the role.</span></div></li>
            @if (mayOpenDirectoryAccess() && !u.super_admin) {<li><div class="av2"><span class="lbl">Emergency contacts</span><b>Which contacts they can see and change</b></div><a class="btn small" routerLink="/access/permissions/operational" [queryParams]="{ person: u.person_id, back: 'user' }" [attr.aria-label]="'Change the emergency contacts of ' + u.name">Change</a></li>}
            @if (mayOpenOfficeAccess() && !u.super_admin) {<li><div class="av2"><span class="lbl">Office assignments</span><b>Which offices' records they work on</b></div><a class="btn small" routerLink="/access/permissions/office-access" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'Change the office assignments of ' + u.name">Change</a></li>}
            @if (mayManageIntakeAssignments()) {<li><div class="av2"><span class="lbl">Relief reviews</span><b>Which relief requests they review</b></div><a class="btn small" [routerLink]="['/access/admin-users', u.person_id, 'relief-intake-assignments']" [attr.aria-label]="'Change the relief reviews of ' + u.name">Change</a></li>}
          </ul>
          @if (maySeeAs(u)) { <button type="button" class="btn seeas" [disabled]="busy()" (click)="seeAs(u)"><app-icon name="eye" [size]="16" />See the portal as {{ u.name }}</button> }
          @if (!lockReason(u) && (may('Grant') || may('Revoke'))) {
            @if (u.disabled_at ? may('Grant') : may('Revoke')) {
              <div class="grp end" role="group" aria-label="Account">
                @if (u.disabled_at) { @if (may('Grant')) { <button type="button" class="btn" (click)="start({ kind: 'enable' })">Turn the account on</button> } }
                @else if (may('Revoke')) { <button type="button" class="btn danger" (click)="start({ kind: 'disable' })">Turn the account off</button> }
                @if (may('Revoke')) { <button type="button" class="btn danger" (click)="start({ kind: 'delete' })">Delete</button> }
              </div>
            } @else if (may('Revoke')) {
              <div class="grp end" role="group" aria-label="Account"><button type="button" class="btn danger" (click)="start({ kind: 'delete' })">Delete</button></div>
            }
          }
        } @else { <p class="muted">Choose a person to see their access.</p> }
      </aside>
    </div>

    @if (acting(); as a) {
      <app-confirm-dialog [title]="actTitle(a)" [confirmLabel]="actLabel(a)" [danger]="a.kind === 'disable' || a.kind === 'delete'" [busy]="busy()" [disabled]="!ready(a)" (confirm)="run(a)" (cancel)="acting.set(null)">
        @switch (a.kind) {
          @case ('role') {
            <p>The role's access replaces what {{ picked()?.name }} has now.</p>
            <label class="field full">Role<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" [value]="roleKey()" (change)="roleKey.set($any($event.target).value)"><option value="">Choose a role</option>@for (r of roles(); track r.key) { <option [value]="r.key" [selected]="r.key === roleKey()">{{ r.title }}</option> }</select></label>
          }
          @case ('scope') {
            <label class="opt"><input type="radio" name="sc" [checked]="lgu()" (change)="lgu.set(true)" /> Whole LGU</label>
            <label class="opt"><input type="radio" name="sc" [checked]="!lgu()" (change)="lgu.set(false)" /> Only these barangays</label>
            @if (!lgu()) {
              <div class="brgys">@for (b of barangays; track b) { <label class="opt"><input type="checkbox" [checked]="chosen().includes(b)" (change)="flip(b)" /> {{ b }}</label> }</div>
            }
          }
          @case ('disable') { <p>{{ picked()?.name }} is signed out everywhere and cannot sign in until the account is turned on again.</p> }
          @case ('enable') { <p>{{ picked()?.name }} can sign in again with the same access.</p> }
          @case ('delete') { <p>Delete {{ picked()?.name }}'s portal account? Their past actions stay in the audit log. This cannot be undone.</p> }
        }
      </app-confirm-dialog>
    }
  `,
  styles:
    LIST_STYLES +
    FIELD_STYLES +
    `
    .split { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--s-3); align-items: start; }
    .split > * { min-width: 0; overflow-wrap: anywhere; }
    .side .btn { white-space: normal; max-width: 100%; }
    /* Designer (9 Dec 2026): room between the panel's parts, and nothing shrinks into its neighbour on a touch screen. */
    .side { display: flex; flex-direction: column; gap: var(--s-4); }
    .side > * { flex-shrink: 0; margin: 0; }
    .who { display: flex; align-items: center; gap: var(--s-3); } .who h2 { margin: 0; font-size: var(--fs-lg); }
    .wn { flex: 1; min-width: 0; } .wn p { margin: 0; font-size: var(--fs-xs); color: var(--muted); } .who .pill { flex: none; }
    .acc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-md); }
    .acc li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); }
    .acc li + li { border-top: 1px solid var(--line); }
    .av2 { flex: 1; min-width: 0; display: grid; gap: var(--s-0); }
    .av2 .lbl { font-size: var(--fs-xs); color: var(--muted); }
    .av2 b { font-weight: 500; color: var(--ink); font-size: var(--fs-sm); }
    .av2 .hint { font-size: var(--fs-xs); color: var(--muted); }
    .acc .btn.small { flex: none; }
    .create { justify-self: start; width: fit-content; display: inline-flex; align-items: center; gap: var(--s-2); }
    .seeas { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); }
    .av { flex: none; width: var(--ctl); height: var(--ctl); border-radius: 50%; display: grid; place-items: center; background: var(--brand-100); color: var(--brand-700); font-size: var(--fs-sm); font-weight: 600; }
    .side .kv { row-gap: var(--s-2); padding: var(--s-3) 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
    .grp { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: var(--s-2); }
    .grp .btn { justify-content: center; text-align: center; }
    .grp.end { padding-top: var(--s-4); border-top: 1px solid var(--line); }
    .grp.end .btn:only-child { grid-column: 1 / -1; }
    .rel { display: flex; flex-direction: column; border-radius: var(--r-md); border: 1px solid var(--line); overflow: hidden; }
    .rel a { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); min-height: var(--ctl-lg); padding: 0 var(--s-3); color: var(--ink); text-decoration: none; font-size: var(--fs-sm); }
    .rel a + a { border-top: 1px solid var(--line); }
    .rel a:hover { background: var(--brand-wash); color: var(--brand-700); } .rel a app-icon { color: var(--muted); flex: none; }
    .tablewrap { max-width: 100%; overflow-x: auto; }
    .tablewrap table { min-width: 34rem; overflow-wrap: normal; }
    @media (max-width: 1100px) { .split { grid-template-columns: minmax(0, 1fr); } }
    .head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); margin-bottom: var(--s-2); }
    .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; } .more { margin-top: var(--s-2); }
    tr.picked td { background: var(--brand-50); }
    .notice.bad { background: var(--rose-50); color: var(--rose); }
    .note.warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .upd { margin-left: var(--s-1); }
    .opt { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); } .opt input { width: 18px; height: 18px; accent-color: var(--brand); }
    .brgys { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-1) var(--s-3); max-height: 260px; overflow: auto; padding: var(--s-1) 0; }
  `,
})
export class LiveAdminUsers {
  /** "MS" for "MSWDO Staff 2": the panel's round badge. */
  protected initials(name: string) {
    return (
      name
        .split(/\s+/)
        .filter((w) => /^[A-Za-z]/.test(w))
        .slice(0, 2)
        .map((w) => w[0].toUpperCase())
        .join('') || '·'
    );
  }
  protected readonly tone = toneOf;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiClient);
  private readonly toasts = inject(Toasts);
  private readonly accessSvc = inject(AccessService);
  protected readonly tab = tabByKey('access')!;
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly items = signal<AdminUser[]>([]);
  protected readonly next = signal<string | null>(null);
  protected readonly roles = signal<RoleOpt[]>([]);
  protected readonly picked = signal<AdminUser | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly problem = signal('');
  protected readonly conflict = signal('');
  protected readonly updated = signal<ReadonlyMap<string, Set<string>>>(new Map());
  protected readonly busy = signal(false);
  protected readonly acting = signal<Act | null>(null);
  protected readonly roleKey = signal('');
  protected readonly lgu = signal(true);
  protected readonly chosen = signal<string[]>([]);
  private readonly me = computed(() => this.accessSvc.current());
  protected mayCreate() {
    return !this.accessSvc.viewingAs() && can(this.me(), 'access', 'Permissions', 'Grant');
  }

  constructor() {
    effect(() => {
      this.accessSvc.current();
      untracked(() => {
        void this.load();
        // E2E1-19: the role list is read only by people who may open Roles; anyone else would get a background 403.
        if (canOpenSub(this.accessSvc.current(), 'access', 'roles'))
          void this.api.get<{ items: RoleOpt[] }>('/staff/roles').then(
            (r) => this.roles.set(r.items),
            () => this.roles.set([]),
          );
        else this.roles.set([]);
      });
    });
  }

  async load(cursor: string | null = null) {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get<{ items: AdminUser[]; next_cursor: string | null }>('/staff/users', {
        query: { include: 'access', limit: 50, cursor: cursor ?? undefined },
      });
      this.items.update((all) => (cursor ? [...all, ...r.items.filter((x) => !all.some((y) => y.id === x.id))] : r.items));
      this.next.set(r.next_cursor ?? null);
      const p = this.picked();
      if (p) this.picked.set(this.items().find((x) => x.id === p.id) ?? null);
      // Redesign A (16 Dec 2026): coming back from one of their access pages, the person is open again.
      const wanted = this.route.snapshot.queryParamMap?.get('person');
      if (!p && wanted) this.picked.set(this.items().find((x) => x.person_id === wanted) ?? null);
    } catch (e) {
      if (!cursor) this.items.set([]);
      this.error.set(describeError(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected scope = scopeText;
  protected access(u: AdminUser) {
    if (u.super_admin) return 'Everything (Super Admin)';
    const tabs = Object.keys(u.person?.tabs ?? {});
    return tabs.length ? tabs.map((t) => tabByKey(t)?.label ?? t).join(', ') : 'No access yet';
  }
  protected upd(u: AdminUser, f: string) {
    return !!this.updated().get(u.id)?.has(f);
  }
  protected may(action: string) {
    const me = this.me();
    return !!me && (me.superAdmin || can(me, 'access', 'Admin users', action));
  }
  protected mayManageIntakeAssignments() {
    return (
      !this.accessSvc.viewingAs() &&
      this.accessSvc.signedIn()?.id === this.me().id &&
      (can(this.me(), 'access', 'Permissions', 'Grant') || can(this.me(), 'access', 'Permissions', 'Revoke'))
    );
  }
  /** New-user walk (16 Dec 2026): which emergency contacts a person can see is set in Directory access, opened for them. */
  protected mayOpenDirectoryAccess() {
    return canOpenSub(this.me(), 'access', 'permissions') && can(this.me(), 'access', 'Permissions', 'View');
  }
  /** Office assignments live under Access control › Permissions. */
  protected mayOpenOfficeAccess() {
    return canOpenSub(this.me(), 'access', 'permissions') && can(this.me(), 'access', 'Permissions', 'View');
  }
  /** The Super Admin, in their own view, can look at the portal as this person to check what they see. */
  protected maySeeAs(u: AdminUser) {
    return !!this.accessSvc.signedIn()?.superAdmin && !this.accessSvc.viewingAs() && u.person_id !== this.me().id && !u.disabled_at;
  }
  protected async seeAs(u: AdminUser) {
    try {
      await this.accessSvc.viewAs(u.person_id);
    } catch (e) {
      this.problem.set("Couldn't switch the view. " + describeError(e));
      return;
    }
    void this.router.navigateByUrl('/');
  }
  protected lockReason(u: AdminUser) {
    if (u.super_admin) return "The Super Admin's access cannot be changed here.";
    if (u.person_id === this.me()?.id) return 'You cannot change your own access. Ask another administrator.';
    return '';
  }
  protected pick(u: AdminUser) {
    this.picked.set(u);
    this.notice.set('');
    this.problem.set('');
  }
  protected start(a: Act) {
    const u = this.picked()!;
    this.problem.set('');
    this.notice.set('');
    this.conflict.set('');
    this.roleKey.set(u.role_key ?? '');
    this.lgu.set(u.scope === 'lgu');
    this.chosen.set(u.scope === 'lgu' ? [] : [...u.scope]);
    this.acting.set(a);
  }
  protected flip(b: string) {
    this.chosen.update((all) => (all.includes(b) ? all.filter((x) => x !== b) : [...all, b]));
  }
  protected ready(a: Act) {
    if (a.kind === 'role') return !!this.roleKey();
    if (a.kind === 'scope') return this.lgu() || this.chosen().length > 0;
    return true;
  }
  protected actTitle(a: Act) {
    const n = this.picked()?.name ?? '';
    return {
      role: 'Give a role to ' + n,
      scope: 'Barangays for ' + n,
      disable: 'Turn off ' + n + "'s account?",
      enable: 'Turn on ' + n + "'s account?",
      delete: 'Delete ' + n + '?',
    }[a.kind];
  }
  protected actLabel(a: Act) {
    return { role: 'Give the role', scope: 'Save barangays', disable: 'Turn off', enable: 'Turn on', delete: 'Delete' }[a.kind];
  }

  protected async run(a: Act) {
    const u = this.picked()!;
    const base = '/staff/users/' + encodeURIComponent(u.id);
    const ev = u.version;
    this.busy.set(true);
    this.updated.set(new Map());
    try {
      let done = '';
      if (a.kind === 'role') {
        await this.api.post(base + '/apply-role', { role_key: this.roleKey(), expected_version: ev });
        done = u.name + ' now has the role ' + (this.roles().find((r) => r.key === this.roleKey())?.title ?? this.roleKey()) + '.';
      } else if (a.kind === 'scope') {
        await this.api.put(base + '/grants', {
          scope: this.lgu() ? 'lgu' : this.chosen(),
          tabs: u.person?.tabs ?? {},
          expected_version: ev,
        });
        done = 'Barangays saved. ' + u.name + ' sees the change the next time the portal loads.';
      } else if (a.kind === 'disable' || a.kind === 'enable') {
        await this.api.patch(base, { disabled: a.kind === 'disable', expected_version: ev });
        done = a.kind === 'disable' ? u.name + "'s account is turned off and signed out." : u.name + "'s account is turned on.";
      } else {
        await this.api.delete(base, { query: { expected_version: ev } });
        done = u.name + "'s account was deleted.";
        this.picked.set(null);
      }
      this.acting.set(null);
      await this.load();
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      this.acting.set(null);
      if (e instanceof ApiError && (e.code === 'VERSION_CONFLICT' || e.status === 404)) {
        try {
          const fresh = await this.api.get<AdminUser>(base);
          this.items.update((all) => all.map((x) => (x.id === fresh.id ? fresh : x)));
          this.picked.set(fresh);
          this.updated.set(new Map([[fresh.id, userChanges(u, fresh)]]));
          this.conflict.set(
            'Someone else changed ' +
              u.name +
              ' while you had it open. Their version is shown with the changes tagged Updated; check it and try again.',
          );
        } catch {
          this.picked.set(null);
          await this.load();
          this.conflict.set(u.name + ' was removed by someone else.');
        }
      } else this.problem.set(e instanceof ApiError && e.status === 400 && e.serverMessage ? e.serverMessage + '.' : describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
}
