import type { RoleOfficeKey, RoleOffices } from '../../core/roles-api';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ACCESS_CHANGE_SHOWS, AccessService, can, canOpenSub, scopeAfterRole, scopeChange } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { grantLeftover } from '../../core/error-copy';
import { BARANGAYS } from '../../core/barangays';
import { tabByKey } from '../../core/nav';
import { listHasKey } from '../dialog';
import { PageFrame } from '../page-frame';
import { ConfirmDialog, FIELD_STYLES, LIST_STYLES, ListState } from './live-bits';
import { Toasts } from '../../core/toast';
import { toneOf } from '../../core/status';
import { Icon } from '../../core/ui';
import { CoordinationApi, scopeWords } from '../../core/coordination-api';
import { contactActionWords, contactActions } from '../../core/contacts-access';
import { load as loadSaved, save as saveSaved } from '../../core/persist';
import { DOMAINS, DomainSpec, Holding, OfficeAccessApi, Ref, hasFunction, readsDirectory } from '../../core/office-access-api';
import { officeFor, officeIdsFor, setUpFromRole } from '../../core/office-fill';
import { RoleGives } from './role-gives';
import { AdminPermissionsApi } from '../../core/admin-permissions-api';
import { APPLY_ROLE_LABELS, barangaysWithRole, postApplyRole } from '../../core/staff-create-api';

/** A role change within this long of the one before it, back to what that one replaced, is a Put back of it. */
const PUT_BACK_WINDOW_MS = 30 * 60 * 1000;

/**
 * Whether the last role change undid the one before it (Put back was pressed), so Put back is not offered again. Only
 * when the two are close together: a role given back days later is a new change, which Put back may undo (live test,
 * 17 Dec 2026, where a role given today matched one taken away two days before).
 */
export function undidTheOneBefore(
  last: { at?: string; before?: { roleKey?: string } | null; after?: { roleKey?: string } | null } | undefined,
  prev: { at?: string; before?: { roleKey?: string } | null; after?: { roleKey?: string } | null } | undefined,
): boolean {
  if (!last || !prev) return false;
  const gap = last.at && prev.at ? Date.parse(last.at) - Date.parse(prev.at) : NaN;
  if (!(gap >= 0 && gap <= PUT_BACK_WINDOW_MS)) return false;
  return prev.before?.roleKey === last.after?.roleKey && prev.after?.roleKey === last.before?.roleKey;
}

/**
 * Whether a role entry changed their role. "Back to the role's access" gives the role they already hold again, so its
 * entry reads X → X: it is not a change Put back can undo, and it must not hide the change before it (live test, 19 Dec
 * 2026). This browser's own list never records one either (`run`, 'reset').
 */
export function changedRole(x: { before?: { roleKey?: string } | null; after?: { roleKey?: string } | null }): boolean {
  return (x.before?.roleKey ?? '') !== (x.after?.roleKey ?? '');
}

type Grant = Record<string, { subs: string[]; items: Record<string, string[]> }>;
/** Every "tab › sub" and "tab › item › action" a grant holds, so two grants can be compared. */
function grantKeys(g: Grant | undefined): Set<string> {
  const out = new Set<string>();
  for (const [tab, t] of Object.entries(g ?? {})) {
    for (const sub of t.subs ?? []) out.add(tab + '/' + sub);
    for (const [item, acts] of Object.entries(t.items ?? {})) for (const a of acts) out.add(tab + '/' + item + '/' + a);
  }
  return out;
}
/**
 * Where a person's sections come from, in words (owner, 17 Dec 2026): "Comes with the role." only when their access is
 * exactly the role's; access added or taken away on Staff permissions says so.
 */
/** Where their emergency-contact actions come from, in words: the role, or a change made on this page. */
export function contactsFrom(have: readonly string[], role: readonly string[]): string {
  const same = have.length === role.length && have.every((a) => role.includes(a));
  if (!have.includes('View'))
    return role.includes('View') ? 'Taken away here: they can’t open emergency contacts.' : 'Their role doesn’t open emergency contacts.';
  const w = contactActionWords(have);
  const lower = w.charAt(0).toLowerCase() + w.slice(1);
  if (same) return 'Their role lets them ' + lower + '.';
  return (role.includes('View') ? 'Changed here: they can ' : 'Given here: they can ') + lower + '.';
}
/**
 * Owner, 18 Dec 2026 ("role first, then their own changes"): how a person's access differs from their role's, by
 * section: sections they have beyond the role, sections of the role they lack, and sections both have but with
 * different pages or actions inside.
 */
export interface RoleDiff {
  extra: string[];
  missing: string[];
  inside: string[];
}
export function roleDifference(have: Grant | undefined, role: Grant | undefined, label: (tab: string) => string): RoleDiff {
  const h = have ?? {},
    r = role ?? {};
  const out: RoleDiff = { extra: [], missing: [], inside: [] };
  for (const t of Object.keys(h)) if (!r[t]) out.extra.push(label(t));
  for (const t of Object.keys(r)) if (!h[t]) out.missing.push(label(t));
  for (const t of Object.keys(h))
    if (r[t]) {
      const a = grantKeys({ [t]: h[t] }),
        b = grantKeys({ [t]: r[t] });
      if (a.size !== b.size || [...a].some((k) => !b.has(k))) out.inside.push(label(t));
    }
  return out;
}
export const sameAsRole = (d: RoleDiff) => !d.extra.length && !d.missing.length && !d.inside.length;
export function sectionsFrom(have: Grant | undefined, role: Grant | undefined): string {
  if (!role) return 'Set by their role, and any changes made here.';
  const h = grantKeys(have),
    r = grantKeys(role);
  const more = [...h].some((k) => !r.has(k)),
    less = [...r].some((k) => !h.has(k));
  if (more && less) return 'Their role, with changes made here.';
  if (more) return 'Their role, plus extra access given here.';
  if (less) return 'Their role, with some access taken away here.';
  return 'Comes with the role.';
}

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
  office?: string;
  grant?: Record<string, { subs: string[]; items: Record<string, string[]> }>;
  contacts?: { lgu: boolean; office_ids: string[]; barangay_ids: string[] } | null;
  /** Owner, 19 Dec 2026 (option A): whose records the role's people see, per Sakuna section. */
  offices?: RoleOffices | null;
}
/**
 * Flow 4 (17 Dec 2026): what a person had before a role was given to them here, so "Put back" restores exactly that
 * (role, sections and barangays). Giving back the old role alone loses any access that was added on top of it.
 */
interface RoleUndo {
  personId: string;
  name: string;
  /** Null when the role they had isn't one of the roles (Put back then sets its title and its exact access). */
  fromKey: string | null;
  fromTitle: string;
  toKey: string;
  scope: Scope;
  tabs: NonNullable<AdminUser['person']>['tabs'];
}
const UNDO_KEY = 'role-undo';
const PUT_BACKS_KEY = 'role-put-backs';
type Act = { kind: 'role' } | { kind: 'reset' } | { kind: 'scope' } | { kind: 'disable' } | { kind: 'enable' } | { kind: 'delete' };

/** The same tree in one key order, so two reads of the same access compare equal. */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return [...v].map(canon).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
    );
  return v;
}
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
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
  imports: [PageFrame, ListState, ConfirmDialog, RouterLink, Icon, RoleGives],
  template: `
    <app-page-frame [tab]="tab" active="admin-users" title="Admin users" desc="Who can sign in to the portal." [live]="true">
      @if (mayCreate()) { <a inBanner class="btn light" routerLink="/access/admin-users/create"><app-icon name="plus" [size]="16" />Create staff account</a> }
    </app-page-frame>
    @if (notice()) { <div class="did-note" role="status">{{ notice() }}</div> }
    @if (conflict()) { <div class="note warn" role="alert">{{ conflict() }}</div> }
    @if (problem()) { <div class="notice bad" role="alert">{{ problem() }}</div> }
    <div class="split">
      <section class="card" aria-labelledby="au-h">
        <div class="head"><h2 id="au-h" class="sr-only">Admin users</h2><span class="muted">{{ items().length }}{{ next() ? '+' : '' }} {{ items().length === 1 ? 'person' : 'people' }}</span></div>
        <app-list-state [loading]="loading() && !items().length" [error]="error()" [count]="items().length" what="admin users" empty="No admin users yet." (retry)="load()" />
        @if (items().length) {
          <div class="tablewrap"><table class="as-cards"><caption class="sr-only">Admin users</caption>
            <thead><tr><th>Name</th><th>Role</th><th>Barangays</th><th>Sections</th><th>Status</th></tr></thead>
            <tbody>
              @for (u of items(); track u.id) {
                <tr [class.picked]="u.id === picked()?.id">
                  <td data-label="Name"><button type="button" class="link" (click)="pick(u)" [attr.aria-pressed]="u.id === picked()?.id">{{ u.name }}</button><div class="muted small">{{ u.email }}</div></td>
                  <td data-label="Role">{{ u.role }}@if (upd(u, 'role')) { <span class="pill tone-gold upd">Updated</span> }</td>
                  <td data-label="Barangays">{{ scope(u.scope) }}@if (upd(u, 'scope')) { <span class="pill tone-gold upd">Updated</span> }</td>
                  <td data-label="Sections" class="nowrap">{{ u.super_admin ? 'All' : u.tab_count }}</td>
                  <td data-label="Status" class="nowrap"><span [class]="'pill tone-' + tone(u.disabled_at ? 'Turned off' : 'Active')">{{ u.disabled_at ? 'Turned off' : 'Active' }}</span>@if (upd(u, 'disabled_at')) { <span class="pill tone-gold upd">Updated</span> }</td>
                </tr>
              }
            </tbody>
          </table></div>
          @if (next()) { <button type="button" class="btn small more" [disabled]="loading()" (click)="load(next())">{{ loading() ? 'Loading…' : 'Show more people' }}</button> }
        }
      </section>
      <!-- Redesign A (owner's pick, 16 Dec 2026): one page per staff member. Everything they can do is listed in one place,
           each with what they have now and one Change button; the account actions (turn off, delete) are set apart at the foot. -->
      <!-- UI audit (Kim, 21 Dec 2026): the table takes the full width; a person's access opens in a drawer from the right. -->
      @if (picked()) {
      <div class="scrim" (click)="closePerson()" aria-hidden="true"></div>
      <aside class="card side drawer" role="dialog" aria-label="Selected person" (keydown.escape)="escapePerson($event)">
        <button type="button" class="btn small shut" (click)="closePerson()">Close</button>
        @if (picked(); as u) {
          <div class="who"><span class="av" aria-hidden="true">{{ initials(u.name) }}</span><div class="wn"><h2>{{ u.name }}</h2><p>{{ u.email }}</p></div><span [class]="'pill tone-' + tone(u.disabled_at ? 'Turned off' : 'Active')">{{ u.disabled_at ? 'Turned off' : 'Active' }}</span></div>
          @if (lockReason(u); as why) { <p class="muted">{{ why }}</p> }
          @if (!lockReason(u) && !may('Grant') && !may('Revoke')) { <p class="muted">Changing people needs the Grant or Revoke action on Permissions.</p> }
          <ul class="acc" [attr.aria-label]="'What ' + u.name + ' can do'">
            <li><div class="av2"><span class="lbl">Role</span><b>{{ u.role }}</b>@if (upd(u, 'role')) { <span class="pill tone-gold upd">Updated</span> }@if (undoFor(u); as un) { <span class="hint">Was {{ un.fromTitle }} before the last change.</span> }</div>
              <div class="btns">@if (undoFor(u)) { <button type="button" class="btn small" [disabled]="busy()" [attr.aria-label]="'Put back the old role of ' + u.name" (click)="putBack(u)">Put back</button> }@if (mayApplyRole(u)) { <button type="button" class="btn small" [attr.aria-label]="'Change the role of ' + u.name" (click)="start({ kind: 'role' })">Change</button> }</div></li>
            <li><div class="av2"><span class="lbl">Barangays</span><b>{{ scope(u.scope) }}</b>@if (upd(u, 'scope')) { <span class="pill tone-gold upd">Updated</span> }</div>@if (mayChangeScope(u)) { <button type="button" class="btn small" [attr.aria-label]="'Change the barangays of ' + u.name" (click)="start({ kind: 'scope' })">Change</button> }</li>
            <!-- One person page (owner, 18 Dec 2026): everything about a person is changed from here; each Change opens their own page. -->
            <li><div class="av2"><span class="lbl">What they can do</span><b>{{ access(u) }}</b>@if (upd(u, 'tab_count')) { <span class="pill tone-gold upd">Updated</span> }
                @if (u.super_admin) { <span class="hint">The Super Admin opens everything.</span> }
                @else if (!rolesRead()) { }
                @else if (diffFromRole(u); as d) {
                  @if (!roleOf(u)) { <span class="hint">Set here; their role isn't in the list of roles.</span> }
                  @else if (same(d)) { <span class="hint">Comes with the role.</span> }
                  @else {
                    <span class="hint">Different from the role:</span>
                    <ul class="diff">
                      @if (d.extra.length) { <li><span class="k">Added here</span> {{ d.extra.join(', ') }}</li> }
                      @if (d.missing.length) { <li><span class="k">Taken away here</span> {{ d.missing.join(', ') }}</li> }
                      @if (d.inside.length) { <li><span class="k">Other pages or actions</span> {{ d.inside.join(', ') }}</li> }
                    </ul>
                    @if (mayReset(u)) { <button type="button" class="btn small reset" [disabled]="busy()" (click)="start({ kind: 'reset' })" [attr.aria-label]="'Give ' + u.name + ' their role’s access again'">Back to the role's access</button> }
                  }
                }</div>@if (mayChangeSections(u)) { <a class="btn small" routerLink="/access/permissions" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'Change what ' + u.name + ' can do'">Change</a> }</li>
            @if (mayOpenDirectoryAccess() && !u.super_admin) {<li><div class="av2"><span class="lbl">Emergency contacts</span><b>{{ areaText(u) }}</b><span class="hint">{{ contactWords(u) }}</span>@if (mayLetThemSee(u)) { <button type="button" class="btn small seeview" [disabled]="busy()" (click)="letThemSee(u)" [attr.aria-label]="'Let ' + u.name + ' see contacts (view only)'" title="View only: they can see contacts, not change them"><app-icon name="eye" [size]="14" />Let them see contacts</button> }</div>
              <!-- Only the Super Admin, signed in as themselves, sets which contacts (server: SUPER_ADMIN_ONLY); anyone else opens it to read. -->
              @if (mayAssignContacts()) { <a class="btn small" routerLink="/access/permissions/operational" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'Change the emergency contacts of ' + u.name">Change</a> }
              @else { <a class="btn small" routerLink="/access/permissions/operational" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'See the emergency contacts of ' + u.name">See</a> }</li>}
            @if (mayOpenOfficeAccess() && !u.super_admin) {<li><div class="av2"><span class="lbl">Offices</span>@if (officeSum(u); as o) { @if (o.held.length) { <b>{{ o.held.join('; ') }}</b><span class="hint">{{ o.asRole ? 'Comes with the role, in' : o.asRole === false ? 'Different from the role, in' : 'In' }} {{ o.sections }} Sakuna {{ o.sections === 1 ? 'section' : 'sections' }}</span> } @else if (!o.empty.length) { <b>None needed</b><span class="hint">They don't work on a Sakuna queue.</span> } @if (o.empty.length) { <span class="hint warn">Needs an office for {{ o.empty.join(', ') }}: that queue is empty for them until then.</span> } } @else { <span class="hint">Which offices' records they work on in Sakuna.</span> }</div>
              <!-- Their own offices, or while viewing as someone, the Offices page only shows them (live test, 19 Dec 2026). -->
              @if (mayChangeOffices(u)) { <a class="btn small" routerLink="/access/permissions/office-access" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'Change the offices of ' + u.name + ' for this person only'">Change</a> }
              @else { <a class="btn small" routerLink="/access/permissions/office-access" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'See the offices of ' + u.name">See</a> }</li>}
            @if (mayManageIntakeAssignments(u)) {<li><div class="av2"><span class="lbl">Relief reviews</span><span class="hint">Which relief requests they review.</span></div><a class="btn small" [routerLink]="['/access/admin-users', u.person_id, 'relief-intake-assignments']" [attr.aria-label]="'Change the relief reviews of ' + u.name">Change</a></li>}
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
        }
      </aside>
      }
    </div>

    @if (acting(); as a) {
      <app-confirm-dialog [title]="actTitle(a)" [confirmLabel]="actLabel(a)" [danger]="a.kind === 'disable' || a.kind === 'delete'" [busy]="busy()" [disabled]="!ready(a)" (confirm)="run(a)" (cancel)="acting.set(null)">
        @switch (a.kind) {
          @case ('role') {
            <p>The role's access replaces what {{ picked()?.name }} has now.</p>
            <label class="field full">Role<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" [value]="roleKey()" (change)="roleKey.set($any($event.target).value)"><option value="">Choose a role</option>@for (g of roleGroups(); track g.office) { <optgroup [label]="g.office">@for (r of g.roles; track r.key) { <option [value]="r.key" [selected]="r.key === roleKey()">{{ r.title }}</option> }</optgroup> }</select></label>
            @if (rolePreview(); as rp) {
              <app-role-gives [role]="rp.role" [names]="placeNames()" [keep]="rp.keep" />
              <p class="muted">{{ roleScopeText(picked()!, rp.role.scope) }}</p>
            } @else if (roleKey() && roleKey() === picked()?.role_key) {
              <p class="muted">{{ picked()?.name }} has this role already. To give its access again, use Back to the role's access.</p>
            }
          }
          @case ('reset') {
            @if (diffFromRole(picked()!); as d) {
              <p>{{ picked()?.name }} gets exactly what the role {{ picked()?.role }} gives:</p>
              <ul class="gone">
                @if (d.extra.length) { <li>Loses {{ d.extra.join(', ') }}</li> }
                @if (d.missing.length) { <li>Gets back {{ d.missing.join(', ') }}</li> }
                @if (d.inside.length) { <li>{{ d.inside.join(', ') }}: pages and actions go back to the role's</li> }
              </ul>
            }
            <p class="muted">{{ resetScopeText(picked()!) }} Their emergency contacts and offices stay as they are; any they have none of yet start as the role's.</p>
          }
          @case ('scope') {
            <label class="opt"><input type="radio" name="sc" [checked]="lgu()" (change)="lgu.set(true)" /> Whole LGU</label>
            <label class="opt"><input type="radio" name="sc" [checked]="!lgu()" (change)="lgu.set(false)" /> Only these barangays</label>
            @if (!lgu()) {
              <div class="brgys">@for (b of barangays; track b) { <label class="opt"><input type="checkbox" [checked]="chosen().includes(b)" (change)="flip(b)" /> {{ b }}</label> }</div>
            }
            @if (scopeBlock(); as why) { <p class="muted" role="status">{{ why }}</p> }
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
    .split { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-3); align-items: start; }
    .scrim { position: fixed; inset: 0; z-index: 39; background: rgba(15, 23, 42, 0.28); }
    .drawer { position: fixed; top: 0; right: 0; bottom: 0; z-index: 40; width: min(440px, 100vw); overflow-y: auto; border-radius: 0; box-shadow: var(--shadow-lift); }
    .drawer .shut { align-self: flex-end; margin-bottom: calc(-1 * var(--s-3)); }
    .split > * { min-width: 0; overflow-wrap: anywhere; }
    .side .btn { white-space: normal; max-width: 100%; }
    /* Designer (9 Dec 2026): room between the panel's parts, and nothing shrinks into its neighbour on a touch screen. */
    .side { display: flex; flex-direction: column; gap: var(--s-4); }
    .side > * { flex-shrink: 0; margin: 0; }
    .who { display: flex; align-items: center; gap: var(--s-3); } .who h2 { margin: 0; font-size: var(--fs-lg); }
    .wn { flex: 1; min-width: 0; } .wn p { margin: 0; font-size: var(--fs-xs); color: var(--muted); } .who .pill { flex: none; }
    .acc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-md); }
    .acc > li { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3); }
    .acc > li + li { border-top: 1px solid var(--line); }
    .av2 { flex: 1; min-width: 0; display: grid; gap: var(--s-0); }
    .av2 .lbl { font-size: var(--fs-xs); color: var(--muted); }
    .av2 b { font-weight: 500; color: var(--ink); font-size: var(--fs-sm); }
    .av2 .hint { font-size: var(--fs-xs); color: var(--muted); }
    .av2 .hint.warn { color: var(--gold-800); }
    /* The row is a grid, so a button there would stretch across it (owner, 18 Dec 2026: "remove excess white space"). */
    .av2 .seeview { justify-self: start; white-space: nowrap; margin-top: var(--s-1); display: inline-flex; align-items: center; gap: var(--s-1); }
    .av2 .reset { justify-self: start; white-space: nowrap; margin-top: var(--s-1); }
    ul.diff { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-0); font-size: var(--fs-sm); }
    ul.diff li { display: block; padding: 0; border: 0; }
    ul.diff .k { color: var(--muted); }
    ul.diff .k::after { content: ':'; }
    ul.gone { margin: 0; padding-left: var(--s-5); }
    .acc .btn.small { flex: none; }
    .acc .btns { display: flex; flex-direction: column; gap: var(--s-1); flex: none; }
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
    /* Live check (26 Dec 2026): at 414 it slid sideways with only the name and the role in sight. Below 800 it no longer
       slides, and in a narrow box each person is the shared phone card (styles.css): the name first, then each value with
       its label. */
    @media (max-width: 799px) { .tablewrap { container: fit / inline-size; } .tablewrap table { min-width: 0; } .tablewrap .small { overflow-wrap: anywhere; } }
    @container fit (max-width: 520px) { .tablewrap td:first-child { flex-direction: column; align-items: flex-start; gap: var(--s-0); } }
    @media (max-width: 1100px) { .split { grid-template-columns: minmax(0, 1fr); } }
    .head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--s-2); margin-bottom: var(--s-2); }
    .small { font-size: var(--fs-xs); } .nowrap { white-space: nowrap; } .more { margin-top: var(--s-2); }
    tr.picked, tr.picked td { background: var(--brand-50); }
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
  /** True once the list of roles was read (it needs Roles): without it, nothing is said about a person's role. */
  protected readonly rolesRead = signal(false);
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
  private readonly coord = inject(CoordinationApi);
  private readonly offices = inject(OfficeAccessApi);
  private readonly permissions = inject(AdminPermissionsApi);
  /** Flow 4: each person's emergency contacts area in words, by person id (null when it could not be read). */
  protected readonly areas = signal<ReadonlyMap<string, string | null>>(new Map());
  private areaNames: Promise<{ barangays: Map<string, string>; offices: Map<string, string> }> | null = null;
  /** The roles grouped by office (sorted), so "MDRRMO staff" is found under its office. */
  protected readonly roleGroups = computed(() => {
    const groups = new Map<string, RoleOpt[]>();
    for (const r of this.roles()) {
      const office = r.office?.trim() || 'Other roles';
      groups.set(office, [...(groups.get(office) ?? []), r]);
    }
    return [...groups.entries()]
      .sort((a, b) => (a[0] === 'Other roles' ? 1 : b[0] === 'Other roles' ? -1 : a[0].localeCompare(b[0])))
      .map(([office, roles]) => ({ office, roles: [...roles].sort((a, b) => a.title.localeCompare(b.title)) }));
  });
  /** What the chosen role gives, before it is given (the shared RoleGives cards), and the contacts area kept when the role sets none. */
  protected readonly rolePreview = computed(() => {
    const u = this.picked(),
      r = this.roles().find((x) => x.key === this.roleKey());
    if (!u || !r?.grant || r.key === u.role_key) return null;
    const area = this.areas().get(u.person_id) ?? '';
    const keep = !r.contacts && area && !area.startsWith('None yet') ? area : '';
    return { role: r, keep };
  });
  /** Office and barangay names, for the role preview. */
  protected readonly placeNames = signal<ReadonlyMap<string, string>>(new Map());
  /**
   * Role changes made in this browser, by person, the last one last: Put back undoes the last one, then the one before
   * it, as the Audit log's role changes do (an older browser kept one change per person, read here as a list of one).
   */
  private readonly undos = signal<Record<string, RoleUndo[]>>(
    Object.fromEntries(
      Object.entries(loadSaved<Record<string, RoleUndo | RoleUndo[]>>(UNDO_KEY, {})).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]),
    ),
  );
  /** When this browser pressed Put back, by person, so that change is never offered back again. */
  private readonly putBacks = signal<Record<string, string>>(loadSaved<Record<string, string>>(PUT_BACKS_KEY, {}));
  /**
   * What the last role change recorded in the audit log, by person: read from the server so "Put back" works in any
   * browser. A change that only reversed the one before it is not offered again (no back and forth).
   */
  private readonly lastChange = signal<ReadonlyMap<string, RoleUndo | null>>(new Map());
  private async readLastChange(u: AdminUser | null) {
    if (!u || u.super_admin || !canOpenSub(this.me(), 'access', 'audit-log')) return;
    type Snap = { name?: string; role?: string; roleKey?: string; scope?: Scope; tabs?: RoleUndo['tabs'] };
    try {
      // More than the few changes looked at, since "Back to the role's access" entries (no change of role) are left out.
      const r = await this.api.get<{ items: { at?: string; before?: Snap | null; after?: Snap | null }[] }>('/staff/audit-log', {
        query: { action: 'staff_user.role.apply', entity_id: u.person_id, limit: 20 },
      });
      const items = r.items.filter(changedRole);
      // Put back pressed in this browser is known for sure; from another browser, a change that reversed the one just
      // before it (within half an hour) counts as one. A role given back hours later is a new change (live run, 18 Dec).
      const mark = this.putBacks()[u.person_id];
      const ours = !!mark && !!items[0]?.at && Math.abs(Date.parse(items[0].at) - Date.parse(mark)) < 5 * 60 * 1000;
      // Owner, 19 Dec 2026: a change and its reversal cancel out, so Put back offers the change before them (a role
      // given and then taken back, as moving people off a deleted role does). A Put back pressed here is such a
      // reversal however long after the change it came, so it is never offered back (no back and forth), and the
      // change before it is offered next, as this browser's own list of changes does.
      let i = ours ? 2 : 0;
      while (items[i + 1] && undidTheOneBefore(items[i], items[i + 1])) i += 2;
      const last = items[i],
        b = last?.before,
        a = last?.after;
      const un: RoleUndo | null =
        b && a?.roleKey && a.roleKey === u.role_key && (b.roleKey ?? '') !== a.roleKey && (b.roleKey || b.role)
          ? {
              personId: u.person_id,
              name: u.name,
              fromKey: b.roleKey ?? null,
              fromTitle: b.role ?? b.roleKey ?? 'their old role',
              toKey: a.roleKey,
              scope: b.scope ?? u.scope,
              tabs: b.tabs ?? {},
            }
          : null;
      this.lastChange.update((m) => new Map(m).set(u.person_id, un));
    } catch {
      // Without the audit log, Put back uses what this browser recorded.
    }
  }
  /**
   * "Put back" shows while the person still has the role given by the last change. That change is the Audit log's last
   * role change when this person may read the log (any browser), else the last one made in this browser. Putting back
   * gives a role (apply-role) and their pages and barangays (grants), so it needs both of those.
   */
  protected undoFor(u: AdminUser): RoleUndo | null {
    const known = this.lastChange();
    const un = known.has(u.person_id) ? known.get(u.person_id) : this.undos()[u.person_id]?.at(-1);
    return un && un.toKey === u.role_key && this.mayApplyRole(u) && canOpenSub(this.me(), 'access', 'permissions') ? un : null;
  }
  /** Adds a change made here to this browser's list for the person, or (null) takes the last one off once put back. */
  private setUndo(personId: string, un: RoleUndo | null) {
    const list = [...(this.undos()[personId] ?? [])];
    if (un) list.push(un);
    else list.pop();
    const next = { ...this.undos(), [personId]: list };
    if (!list.length) delete next[personId];
    this.undos.set(next);
    saveSaved(UNDO_KEY, next);
  }
  protected areaText(u: AdminUser) {
    const a = this.areas().get(u.person_id);
    return a === undefined ? 'Reading…' : (a ?? 'Which contacts they can see and change');
  }
  protected contactWords(u: AdminUser) {
    const have = contactActions(u.person?.tabs);
    // Without the list of roles there is nothing to compare with: say what they can do, not where it came from.
    const from = this.rolesRead()
      ? contactsFrom(have, contactActions(this.roles().find((r) => r.key === u.role_key)?.grant))
      : have.includes('View')
        ? 'They can ' + contactActionWords(have).charAt(0).toLowerCase() + contactActionWords(have).slice(1) + '.'
        : 'They can’t open emergency contacts.';
    // They may open contacts but have no area yet, so they still see none: say what to do next.
    const noArea = this.areas().get(u.person_id)?.startsWith('None yet');
    return have.includes('View') && noArea ? from + ' Next, choose which contacts with Change.' : from;
  }
  private names() {
    return (this.areaNames ??= Promise.all([
      this.coord.barangays().catch(() => ({ items: [] as { id: string; name: string }[] })),
      this.officeNames(),
    ]).then(([b, offices]) => ({ barangays: new Map(b.items.map((x) => [x.id, x.name] as const)), offices })));
  }
  /**
   * Office names, from the office lists the Offices row reads already (every office, to anyone with View on
   * Permissions). The Coordination directory's context is asked only by someone who may open the directory: anyone else
   * gets a 403 there, and the row said "1 office" instead of its name (live test, 19 Dec 2026).
   */
  private async officeNames(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (this.mayOpenOfficeAccess())
      for (const { offices } of await this.readOfficeLists().catch(() => [])) for (const o of offices) out.set(o.id, o.name);
    if (!out.size && readsDirectory(this.me())) {
      const c = await this.coord.context().catch(() => null);
      for (const o of c?.choices?.offices ?? []) out.set(o.id, o.name);
    }
    return out;
  }
  /** Each Sakuna section's office assignments, read once per visit (fresh after a change on this page). */
  private officeLists?: Promise<{ d: DomainSpec; holdings: Map<string, Holding>; offices: Ref[] }[]>;
  private readOfficeLists() {
    const superAdmin = !!this.me()?.superAdmin;
    return (this.officeLists ??= Promise.all(
      DOMAINS.filter((d) => !d.superAdminOnly || superAdmin).map(async (d) => ({ d, ...(await this.offices.holdings(d)) })),
    ));
  }
  protected readonly offSums = signal<Map<string, { held: string[]; sections: number; empty: string[]; asRole: boolean | null } | null>>(
    new Map(),
  );
  protected officeSum(u: AdminUser) {
    return this.offSums().get(u.person_id) ?? null;
  }
  /** Reads which offices the person holds in each Sakuna section, for the panel's Offices row. */
  private async readOffices(u: AdminUser | null, fresh = false) {
    if (fresh) {
      this.officeLists = undefined;
      this.offSums.set(new Map());
    }
    if (!u || u.super_admin || !this.mayOpenOfficeAccess()) return;
    try {
      const lists = await this.readOfficeLists();
      const byOffice = new Map<string, string[]>();
      const empty: string[] = [];
      const person = { superAdmin: false, tabs: u.person?.tabs ?? {} };
      const every: string[] = [];
      // Option A (owner, 19 Dec 2026): whether their offices are the ones their role gives, or set for them only.
      const role = this.roleOf(u);
      let asRole: boolean | null = role ? true : null;
      for (const { d, holdings, offices } of lists) {
        const ids = holdings.get(u.person_id)?.office_ids ?? [];
        if (role && hasFunction(person, d)) {
          const set = role.offices?.[d.key as RoleOfficeKey];
          const own = officeFor(role.office ?? '', offices);
          const want = set ? officeIdsFor(set, own, offices) : own ? [own.id] : null;
          if (!want || want.length !== ids.length || want.some((x) => !ids.includes(x))) asRole = false;
        }
        // Every office in a section (the MDRRMO consolidates damage reports, owner 21 Nov 2026) reads as that, not as 24 names.
        if (offices.length > 1 && offices.every((o) => ids.includes(o.id))) {
          every.push(d.label);
          continue;
        }
        for (const id of ids) {
          const name = offices.find((o) => o.id === id)?.name ?? 'An office';
          byOffice.set(name, [...(byOffice.get(name) ?? []), d.label]);
        }
        if (!ids.length && hasFunction(person, d)) empty.push(d.label);
      }
      // Short on the panel (owner: "be very mindful of the ui"): the offices by name, how many sections; Change shows which.
      const names = [...byOffice.keys()];
      const held = [
        ...(names.length > 2 ? [names[0] + ' and ' + (names.length - 1) + ' more offices'] : names.length ? [names.join(' and ')] : []),
        ...(every.length ? ['every office in ' + every.join(', ')] : []),
      ];
      const sections = new Set([...byOffice.values()].flat()).size + every.length;
      this.offSums.update((m) => new Map(m).set(u.person_id, { held, sections, empty, asRole }));
    } catch {
      this.officeLists = undefined;
      this.offSums.update((m) => new Map(m).set(u.person_id, null));
    }
  }
  /** Reads the person's contacts area for the panel's Emergency contacts row. */
  private async readArea(u: AdminUser | null) {
    if (!u || u.super_admin || !this.mayOpenDirectoryAccess()) return;
    const id = u.person_id;
    try {
      const [a, n] = await Promise.all([this.coord.assignment(id), this.names()]);
      const s = a.scope;
      const none = !s || (!s.lgu && !s.office_ids.length && !s.barangay_ids.length && !s.event_ids.length && !s.centre_ids.length);
      const all = !!s && s.lgu && !s.office_ids.length && !s.barangay_ids.length && !s.event_ids.length && !s.centre_ids.length;
      const words = none
        ? 'None yet: they see no contacts'
        : all
          ? 'All contacts (whole LGU)'
          : scopeWords({ ...s!, lgu: false }, n.barangays, n.offices);
      this.areas.update((m) => new Map(m).set(id, words.charAt(0).toUpperCase() + words.slice(1)));
    } catch {
      this.areas.update((m) => new Map(m).set(id, null));
    }
  }
  protected mayCreate() {
    return !this.accessSvc.viewingAs() && can(this.me(), 'access', 'Permissions', 'Grant');
  }

  constructor() {
    effect(() => {
      const me = this.accessSvc.current();
      untracked(() => {
        // Switching to "See the portal as" someone who can't open Admin users leaves this page: nothing to read.
        if (!canOpenSub(me, 'access', 'admin-users')) return;
        void this.load();
        // E2E1-19: the role list is read only by people who may open Roles; anyone else would get a background 403.
        this.rolesRead.set(false);
        if (canOpenSub(this.accessSvc.current(), 'access', 'roles')) void this.readRoles();
        else this.roles.set([]);
      });
    });
  }

  private async readRoles() {
    try {
      const r = await this.api.get<{ items: RoleOpt[] }>('/staff/roles');
      this.roles.set(r.items);
      this.rolesRead.set(true);
    } catch {
      this.roles.set([]);
      this.rolesRead.set(false);
    }
  }
  /** One person, read on their own (`GET /staff/users/:id`), for someone past the first page of 50; null if they are gone. */
  private async readOne(id: string): Promise<AdminUser | null> {
    try {
      return await this.api.get<AdminUser>('/staff/users/' + encodeURIComponent(id));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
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
      // Redesign A (16 Dec 2026): coming back from one of their access pages, the person is open again.
      const wanted = p ? null : this.route.snapshot.queryParamMap?.get('person');
      const found = p ? this.items().find((x) => x.id === p.id) : wanted ? this.items().find((x) => x.person_id === wanted) : undefined;
      // Past the first 50 people (the list reads 50 at a time), the person open here is read on their own.
      const id = p?.id ?? wanted;
      this.picked.set(found ?? (id ? await this.readOne(id) : null));
      // Offices first: the contacts area names its offices from the same lists, so they are read once.
      void this.readOffices(this.picked(), true);
      void this.readArea(this.picked());
      void this.readLastChange(this.picked());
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
  protected roleOf(u: AdminUser) {
    return this.roles().find((r) => r.key === u.role_key) ?? null;
  }
  /** Their sections compared with their role's: empty when they match. */
  protected diffFromRole(u: AdminUser) {
    return roleDifference(u.person?.tabs, this.roleOf(u)?.grant, (t) => tabByKey(t)?.label ?? t);
  }
  /** "Back to the role's access": gives their role again (apply-role), so it needs what Change role needs. */
  protected readonly same = sameAsRole;
  protected mayReset(u: AdminUser) {
    return !u.super_admin && !!this.roleOf(u) && this.mayApplyRole(u);
  }
  /**
   * Giving a role (`POST /staff/users/:id/apply-role`) replaces their access, so the server asks for the Roles page and
   * both Grant and Revoke on Permissions (Milagros-Backend access/admin-routes.ts, access/admin.ts `applyRole`).
   */
  protected mayApplyRole(u: AdminUser) {
    return !this.lockReason(u) && canOpenSub(this.me(), 'access', 'roles') && this.may('Grant') && this.may('Revoke');
  }
  /** Barangays are saved with their grants (`PUT /staff/users/:id/grants`), which the server keeps for Permissions. */
  protected mayChangeScope(u: AdminUser) {
    return !this.lockReason(u) && canOpenSub(this.me(), 'access', 'permissions') && (this.may('Grant') || this.may('Revoke'));
  }
  /** Why the chosen barangays can't be saved: adding needs Grant, taking away needs Revoke (as the server counts it). */
  protected scopeBlock(): string {
    const u = this.picked();
    if (!u) return '';
    const c = scopeChange(u.scope, this.lgu() ? 'lgu' : this.chosen());
    if (c.adds && !this.may('Grant')) return 'Adding barangays needs the Grant action on Permissions.';
    if (c.removes && !this.may('Revoke')) return 'Taking barangays away needs the Revoke action on Permissions.';
    return '';
  }
  /** What giving the role does to their barangays, in words (the server sets them with the role). */
  protected roleScopeText(u: AdminUser, roleScope: 'lgu' | 'barangay' | undefined) {
    const after = scopeAfterRole(u.scope, roleScope);
    if (same(after, u.scope)) return 'Their barangays stay: ' + scopeText(u.scope) + '.';
    return after === 'lgu'
      ? 'Their barangays become the whole LGU, as the role gives.'
      : 'They have no barangays after this: choose them under Barangays.';
  }
  protected resetScopeText(u: AdminUser) {
    return this.roleScopeText(u, this.roleOf(u)?.scope);
  }
  protected sectionsHint(u: AdminUser) {
    if (u.super_admin) return 'The Super Admin opens everything.';
    return sectionsFrom(u.person?.tabs, this.roles().find((r) => r.key === u.role_key)?.grant);
  }
  protected upd(u: AdminUser, f: string) {
    return !!this.updated().get(u.id)?.has(f);
  }
  /**
   * Grant or Revoke, as the server checks them for every change to a person: on Permissions (Milagros-Backend
   * access/admin.ts `canGrant`/`canRevoke`), not on Admin users.
   */
  protected may(action: string) {
    const me = this.me();
    return !!me && (me.superAdmin || can(me, 'access', 'Permissions', action));
  }
  /** Changing a person's sections (on top of their role) is Staff permissions, opened for them. */
  protected mayChangeSections(u: AdminUser) {
    return (
      !u.super_admin &&
      !this.lockReason(u) &&
      !this.accessSvc.viewingAs() &&
      canOpenSub(this.me(), 'access', 'permissions') &&
      this.mayGrantAccess()
    );
  }
  private mayGrantAccess() {
    const me = this.me();
    return !!me && (me.superAdmin || can(me, 'access', 'Permissions', 'Grant'));
  }
  /**
   * Live test (17 Dec 2026), moved here from the contacts area page (18 Dec): a person whose role can't open emergency
   * contacts gets "See contacts" (view only) in one press, without the long Staff permissions page.
   */
  protected mayLetThemSee(u: AdminUser) {
    return (
      !u.super_admin &&
      !this.lockReason(u) &&
      !this.accessSvc.viewingAs() &&
      !contactActions(u.person?.tabs).includes('View') &&
      canOpenSub(this.me(), 'access', 'permissions') &&
      this.mayGrantAccess()
    );
  }
  protected async letThemSee(u: AdminUser) {
    const base = '/staff/users/' + encodeURIComponent(u.id);
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    try {
      const fresh = await this.api.get<AdminUser>(base);
      const tabs: NonNullable<AdminUser['person']>['tabs'] = structuredClone(fresh.person?.tabs ?? {});
      const sak = tabs['sakuna'] ?? { subs: [], items: {} };
      const items = sak.items['Coordination directory'] ?? [];
      tabs['sakuna'] = {
        subs: sak.subs.includes('coordination-directory') ? sak.subs : [...sak.subs, 'coordination-directory'],
        items: { ...sak.items, 'Coordination directory': items.includes('View') ? items : [...items, 'View'] },
      };
      await this.api.put(base + '/grants', { tabs, expected_version: fresh.version });
      await this.load();
      const done = u.name + ' can now see emergency contacts (view only).';
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      this.problem.set(this.leftoverProblem(u, e) ?? "Couldn't let them see the contacts. " + describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  /**
   * Relief reviews (Milagros-Backend relief-intake/service.ts `control`/`assertAssignable`): Admin users and Permissions,
   * Grant or Revoke there, signed in as themselves; nobody else's for the Super Admin and nobody their own, except that the
   * Super Admin may give themselves one (owner, 15 Dec 2026).
   */
  protected mayManageIntakeAssignments(u: AdminUser) {
    const me = this.me();
    const editable = u.super_admin ? !!me.superAdmin && u.person_id === me.id : u.person_id !== me.id;
    return (
      editable &&
      !this.accessSvc.viewingAs() &&
      this.accessSvc.signedIn()?.id === me.id &&
      canOpenSub(me, 'access', 'permissions') &&
      (can(me, 'access', 'Permissions', 'Grant') || can(me, 'access', 'Permissions', 'Revoke'))
    );
  }
  /** Which contacts someone sees is set only by the Super Admin, signed in as themselves (server: SUPER_ADMIN_ONLY). */
  protected mayAssignContacts() {
    return !!this.accessSvc.signedIn()?.superAdmin && !this.accessSvc.viewingAs();
  }
  /** New-user walk (16 Dec 2026): which emergency contacts a person can see is set in Directory access, opened for them. */
  protected mayOpenDirectoryAccess() {
    return canOpenSub(this.me(), 'access', 'permissions') && can(this.me(), 'access', 'Permissions', 'View');
  }
  /** Office assignments open from this page, for the person picked here. */
  protected mayOpenOfficeAccess() {
    return canOpenSub(this.me(), 'access', 'permissions') && can(this.me(), 'access', 'Permissions', 'View');
  }
  /**
   * Whether the Offices page lets you change this person's offices (office-access.ts `canEdit` and `lockReason`): not your
   * own, never while viewing as someone, and Grant and Revoke on Permissions (the Super Admin has them). Otherwise the row
   * offers See, as the Emergency contacts row does.
   */
  protected mayChangeOffices(u: AdminUser) {
    return !this.lockReason(u) && this.may('Grant') && this.may('Revoke');
  }
  /** The Super Admin, in their own view, can look at the portal as this person to check what they see. */
  protected maySeeAs(u: AdminUser) {
    return !!this.accessSvc.signedIn()?.superAdmin && !this.accessSvc.viewingAs() && u.person_id !== this.me().id && !u.disabled_at;
  }
  protected async seeAs(u: AdminUser) {
    this.accessSvc.rememberViewAsReturn('/access/admin-users?person=' + encodeURIComponent(u.person_id));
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
    // As on Roles, Permissions and Offices: changes to people are made from your own account, never while viewing as someone.
    if (this.accessSvc.viewingAs()) return 'You are seeing the portal as someone else. Go back to your own view to change people.';
    return '';
  }
  /** Closes the person drawer (UI audit, 21 Dec 2026). */
  protected closePerson() {
    this.picked.set(null);
  }
  /** Escape closes a list that is open in the drawer first (its Role), then the drawer. */
  protected escapePerson(e: Event) {
    if (!listHasKey(e)) this.closePerson();
  }
  protected pick(u: AdminUser) {
    this.picked.set(u);
    if (!this.areas().has(u.person_id)) void this.readArea(u);
    if (!this.offSums().has(u.person_id)) void this.readOffices(u);
    void this.readLastChange(u);
    this.notice.set('');
    this.problem.set('');
  }
  protected start(a: Act) {
    const u = this.picked()!;
    this.problem.set('');
    this.notice.set('');
    this.conflict.set('');
    // Owner, 19 Dec 2026: Change role starts with nothing chosen, so the preview shows what the new role gives.
    this.roleKey.set('');
    if (a.kind === 'role') void this.names().then((n) => this.placeNames.set(new Map([...n.offices, ...n.barangays])));
    this.lgu.set(u.scope === 'lgu');
    this.chosen.set(u.scope === 'lgu' ? [] : [...u.scope]);
    this.acting.set(a);
  }
  protected flip(b: string) {
    this.chosen.update((all) => (all.includes(b) ? all.filter((x) => x !== b) : [...all, b]));
  }
  protected ready(a: Act) {
    if (a.kind === 'role') return !!this.roleKey() && this.roleKey() !== this.picked()?.role_key;
    if (a.kind === 'scope') return (this.lgu() || this.chosen().length > 0) && !this.scopeBlock();
    return true;
  }
  protected actTitle(a: Act) {
    const n = this.picked()?.name ?? '';
    return {
      role: 'Give a role to ' + n,
      reset: 'Give ' + n + " their role's access again?",
      scope: 'Barangays for ' + n,
      disable: 'Turn off ' + n + "'s account?",
      enable: 'Turn on ' + n + "'s account?",
      delete: 'Delete ' + n + '?',
    }[a.kind];
  }
  protected actLabel(a: Act) {
    return {
      role: 'Give the role',
      reset: "Back to the role's access",
      scope: 'Save barangays',
      disable: 'Turn off',
      enable: 'Turn on',
      delete: 'Delete',
    }[a.kind];
  }

  /**
   * A save the server refused because their access still names something the portal no longer has (INVALID_GRANT; seen
   * live 20 Dec 2026: a removed Tulong program). The access editor takes such leftovers off when it saves, so say so.
   */
  private leftoverProblem(u: AdminUser, e: unknown): string | null {
    const what = e instanceof ApiError ? grantLeftover(e.code, e.details) : null;
    return what
      ? u.name +
          "'s access still includes " +
          what +
          ', which is no longer in the portal. Under What they can do, press Change, then Save: that takes it off. Then try again.'
      : null;
  }

  /** Flow 4: gives back the role they had before it was changed here, and exactly the sections and barangays they had. */
  protected async putBack(u: AdminUser) {
    const un = this.undoFor(u);
    if (!un) return;
    const base = '/staff/users/' + encodeURIComponent(u.id);
    this.busy.set(true);
    this.notice.set('');
    this.problem.set('');
    this.conflict.set('');
    try {
      // The old role may have been deleted since (apply-role answers 404 NOT_FOUND for a deleted role): then it is put
      // back as a role that isn't in the list, by its title and the exact access they had.
      let byTitle = !un.fromKey;
      if (un.fromKey)
        try {
          await postApplyRole(this.api, u.id, un.fromKey, u.version, await this.putBackIds(un));
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404 && e.code === 'NOT_FOUND')) throw e;
          byTitle = true;
        }
      const fresh = await this.api.get<AdminUser>(base);
      let version = fresh.version;
      // Barangays given with the role are names here already; an older server drops them, and then they are saved here.
      if (!same(fresh.person?.tabs ?? {}, un.tabs) || !same(fresh.scope, un.scope))
        version = (await this.api.put<AdminUser>(base + '/grants', { scope: un.scope, tabs: un.tabs, expected_version: version })).version;
      // A role that isn't one of the roles: its title back, which also ends holding the role given here (server, 19 Dec).
      if (byTitle && fresh.role !== un.fromTitle) await this.api.patch(base, { role_title: un.fromTitle, expected_version: version });
      this.setUndo(u.person_id, null);
      const marks = { ...this.putBacks(), [u.person_id]: new Date().toISOString() };
      this.putBacks.set(marks);
      saveSaved(PUT_BACKS_KEY, marks);
      await this.load();
      void this.readArea(this.picked());
      // Put back gives back the role, pages and barangays; offices and contacts set from the role given are not undone.
      const done =
        u.name +
        ' has the role ' +
        un.fromTitle +
        ' again, with the pages and barangays they had. Their offices and emergency contacts stay as they are now.';
      this.notice.set(done);
      this.toasts.success(done);
    } catch (e) {
      this.problem.set(this.leftoverProblem(u, e) ?? "Couldn't put the old role back. " + describeError(e, APPLY_ROLE_LABELS));
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }
  /**
   * The barangays Put back gives with a barangay role, as catalog ids, so role and barangays are one write (backend
   * 1f26626). Only for someone who may read the catalog (Permissions, View); undefined when a name isn't in it or it
   * can't be read: then the barangays are saved on their own afterwards, as before.
   */
  private async putBackIds(un: RoleUndo): Promise<string[] | undefined> {
    const me = this.me();
    const names = barangaysWithRole(me, this.roles().find((r) => r.key === un.fromKey)?.scope, un.scope);
    if (!names || !this.may('View')) return undefined;
    try {
      const byName = new Map((await this.permissions.catalog()).barangays.map((b) => [b.name, b.id] as const));
      const ids = names.map((n) => byName.get(n) ?? '');
      return ids.every(Boolean) ? ids : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Owner, 18 Dec 2026: after a role is given, their Sakuna offices and their emergency contacts start as the role's
   * office, only where they have none yet. A failure here never undoes the role; it says what to do instead.
   */
  private async fillOffices(u: AdminUser, roleKey: string, replace = true): Promise<string> {
    const role = this.roles().find((r) => r.key === roleKey);
    if (!role) return '';
    try {
      const fresh = await this.api.get<AdminUser>('/staff/users/' + encodeURIComponent(u.id));
      const me = this.accessSvc.signedIn();
      return await setUpFromRole(
        { offices: this.offices, coord: this.coord },
        { personId: u.person_id, tabs: fresh.person?.tabs ?? {}, scope: fresh.scope },
        role,
        !!me?.superAdmin && !this.accessSvc.viewingAs(),
        replace,
      );
    } catch (e) {
      return (
        "Their Sakuna offices and emergency contacts couldn't be set from the role (" + describeError(e) + '); set them on their page.'
      );
    }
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
        const to = this.roleKey();
        await this.api.post(base + '/apply-role', { role_key: to, expected_version: ev });
        done = u.name + ' now has the role ' + (this.roles().find((r) => r.key === to)?.title ?? to) + '.';
        done = (done + ' ' + (await this.fillOffices(u, to))).trim();
        // Flow 4: what they had before, for "Put back". Each change is kept, the last one last, so Put back undoes them
        // one at a time, as the Audit log's role changes are undone; a change straight back to the role the last change
        // replaced cancels that change out (owner, 19 Dec 2026).
        const last = this.undos()[u.person_id]?.at(-1);
        // The same rule as the Audit log's entries ({@link changedRole}): giving the role they hold is not a change.
        if (changedRole({ before: { roleKey: u.role_key ?? undefined }, after: { roleKey: to } })) {
          if (last && last.toKey === u.role_key && last.fromKey === to) this.setUndo(u.person_id, null);
          else
            this.setUndo(u.person_id, {
              personId: u.person_id,
              name: u.name,
              fromKey: u.role_key,
              fromTitle: u.role,
              toKey: to,
              scope: u.scope,
              tabs: structuredClone(u.person?.tabs ?? {}),
            });
        }
      } else if (a.kind === 'reset') {
        await this.api.post(base + '/apply-role', { role_key: u.role_key, expected_version: ev });
        // What they can do only: their barangays, emergency contacts and offices stay (the dialog says so).
        done = (
          u.name +
          ' has the access of the role ' +
          u.role +
          ' again. ' +
          (await this.fillOffices(u, u.role_key ?? '', false))
        ).trim();
      } else if (a.kind === 'scope') {
        await this.api.put(base + '/grants', {
          scope: this.lgu() ? 'lgu' : this.chosen(),
          tabs: u.person?.tabs ?? {},
          expected_version: ev,
        });
        // The portal reads a person's access again every 5 minutes and when its tab comes back into view (ACCESS_MODEL A2).
        done = 'Barangays saved. ' + u.name + ' sees the change ' + ACCESS_CHANGE_SHOWS + '.';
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
          // They are still there, so a 404 on giving a role is the role: it was deleted (apply-role, NOT_FOUND).
          if (e.status === 404 && (a.kind === 'role' || a.kind === 'reset')) {
            void this.readRoles();
            this.conflict.set('That role no longer exists. Choose another role.');
          } else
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
      } else this.problem.set(this.leftoverProblem(u, e) ?? describeError(e, { scope: 'Barangays', role_key: 'Role' }));
    } finally {
      this.busy.set(false);
    }
  }
}
