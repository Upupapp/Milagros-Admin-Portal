import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ACCESS_CHANGE_SHOWS, AccessService, canOpenSub, notMyStaff, scopeAfterRole, scopeChange, type Scope } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { auditSentence, type AuditEntry } from '../../core/audit-labels';
import { BARANGAYS } from '../../core/barangays';
import { contactActionWords, contactActions, withContactAction } from '../../core/contacts-access';
import { CoordinationApi, scopeWords, type CoordinationScope } from '../../core/coordination-api';
import { dateTime, dayTime, fmtDate } from '../../core/dates';
import { grantLeftover } from '../../core/error-copy';
import { noAnswer } from '../../core/lost-answer';
import { tabByKey } from '../../core/nav';
import { DOMAINS, OfficeAccessApi, hasFunction, type DomainSpec } from '../../core/office-access-api';
import {
  comesAlone,
  fillContactsFromRole,
  givesContacts,
  givesEveryContact,
  moveContacts,
  officesAfter,
  roleGives,
  setUpRole,
  type RoleBefore,
  type RoleSetup,
  type SetUp,
} from '../../core/office-fill';
import { listed, officeState } from '../../core/office-needs';
import { ReliefIntakeAssignmentApi } from '../../core/relief-intake-assignment-api';
import { ServicesApi, type RequestRow } from '../../core/services-api';
import {
  accessChange,
  accountChanges,
  changeWords,
  differenceText,
  initials,
  noRole,
  nothingChanges,
  officeSum,
  pagesOf,
  roleName,
  roleToPutBack,
  sameScope,
  sameTabs,
  sectionText,
  tabsOf,
  withoutRefused,
  type AccessChange,
  type AccountPart,
  type RoleEntry,
  type RoleWas,
  type StaffAccount,
  type StaffRole,
} from '../../core/staff-accounts';
import { APPLY_ROLE_LABELS, barangaysWithRole, postApplyRole } from '../../core/staff-create-api';
import { Toasts } from '../../core/toast';
import { typedPart } from '../../core/typed-work';
import { Icon } from '../../core/ui';
import { DialogKeys } from '../dialog';
import { beginRead, readOn } from './audit-read';
import { AsOf, ConfirmDialog, FIELD_STYLES } from './live-bits';
import { officeShortName } from './relief-kit';
import { roleContactsText } from './role-gives';
import { RoleMemory, StaffBook } from './staff-book';
import { StaffPasswordHelp } from './staff-password-help';

type BoxKind = 'name' | 'role' | 'reset' | 'scope' | 'contacts' | 'back' | 'off' | 'on' | 'delete';
interface Box {
  kind: BoxKind;
  /** The account as it was when the box opened: a save never goes over something newer. */
  was: StaffAccount;
  /** The same before the first of several saves (Put back), for what came with the role they had. */
  first: StaffAccount;
  back?: RoleWas;
}
interface Message {
  kind: 'ok' | 'warn' | 'bad';
  text: string;
}
/** `no`: not saved, and the box says why. `gone`: the account was deleted. `no-role`: the role was. */
type Saved = { now: StaffAccount } | 'no' | 'gone' | 'no-role';

const LABELS = { ...APPLY_ROLE_LABELS, scope: 'Barangays', role_key: 'Role', name: 'Name' };
const SEES = ' They see it ' + ACCESS_CHANGE_SHOWS + '.';
const pathOf = (u: Pick<StaffAccount, 'id'>) => '/staff/users/' + encodeURIComponent(u.id);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const emptyLists = (needs: readonly DomainSpec[]) =>
  `No office for ${listed(needs.map((d) => d.label))}, so ${needs.length === 1 ? 'that list is' : 'those lists are'} empty for them.`;

/**
 * One person in Admin users, from the right over the list (owner, 18 Dec 2026: everything about a person is changed from
 * here). On top what needs doing; then one row for each thing they have, with one word to change it; then what they did
 * last. The name, the messages and the buttons at the foot never scroll away (26 Dec 2026).
 *
 * Name, role, barangays and the account itself are changed in a box here; what they can do, their offices, their contacts
 * and their relief reviews each have a page of their own.
 */
@Component({
  selector: 'app-admin-user-panel',
  imports: [AsOf, ConfirmDialog, DialogKeys, Icon, RouterLink, StaffPasswordHelp],
  template: `
    <div class="scrim" (click)="leave()" aria-hidden="true"></div>
    <section class="panel" role="dialog" aria-modal="true" aria-labelledby="au-who" appDialog (dismiss)="leave()">
      <header class="top">
        <div class="who">
          @if (u(); as u) {
            <span class="av" aria-hidden="true">{{ badge(u.name) }}</span>
            <div class="wn">
              <h2><span id="au-who">{{ u.name }}</span>@if (tag('name')) {<span class="pill plain tone-gold upd">Updated</span>}@if (mayGrant()) {<button type="button" class="pen" (click)="start('name')" [attr.aria-label]="'Change the name of ' + u.name" title="Change name"><app-icon name="edit" [size]="16" /></button>}</h2>
              <div class="sub"><span class="mail">{{ u.email ?? 'No email yet' }}</span><app-as-of [at]="at()" [busy]="reading()" label="Read this person again" (again)="again()" /></div>
              @if (lastIn(); as t) { <div class="sub">{{ t }}</div> }
            </div>
            @if (u.disabled_at) { <span class="pill plain tone-slate">Turned off</span> }
          } @else { <h2 id="au-who" class="wn">Staff account</h2> }
          <button type="button" class="shut" (click)="leave()" aria-label="Close" title="Close" data-dialog-start><app-icon name="x" [size]="20" /></button>
        </div>
        @if (msg(); as m) {
          @if (m.kind === 'ok') { <p class="did-note" role="status">{{ m.text }}</p> }
          @else { <p class="say" [class.bad]="m.kind === 'bad'" role="alert">{{ m.text }}</p> }
        }
      </header>

      <div class="body">
        @if (u(); as u) {
          @if (locked(); as why) { <p class="note1">{{ why }}</p> }
          @else if (!mayGrant() && !mayRevoke()) { <p class="note1">You can look only. Ask the Super Admin if you need to change this.</p> }
          @if (notes().length || different()) {
            <ul class="attn" aria-label="What needs doing">
              @for (n of notes(); track n) { <li>{{ n }}</li> }
              @if (different(); as d) { <li>Different from the role: {{ d }}. @if (mayApplyRole()) {<button type="button" class="word in" (click)="start('reset')">Back to the role</button>}</li> }
            </ul>
          }
          @if (!u.super_admin) {
            <ul class="rows" [attr.aria-label]="'What ' + u.name + ' has'">
              <li><span class="k">Role</span>
                <div class="v"><b>{{ roleNow() }}</b>@if (tag('role')) {<span class="pill plain tone-gold upd">Updated</span>}
                  @if (roleOffice(); as o) { <span class="s">{{ o }}</span> }
                  @if (backTo(); as b) { <span class="s">{{ b.key ? 'Was ' + b.title + '.' : 'Had pages of their own before.' }} <button type="button" class="word in" (click)="start('back')" [attr.aria-label]="'Put back what ' + u.name + ' had before'">Put back</button></span> }
                </div>
                @if (mayApplyRole()) { <button type="button" class="word" (click)="start('role')" [attr.aria-label]="'Change the role of ' + u.name">{{ hasNoRole() ? 'Give a role' : 'Change' }}</button> }</li>
              <li><span class="k">Barangays</span>
                <div class="v"><b>{{ scopeMain() }}</b>@if (tag('scope')) {<span class="pill plain tone-gold upd">Updated</span>}@if (scopeAll(); as all) { <span class="s">{{ all }}</span> }</div>
                @if (mayChangeScope()) { <button type="button" class="word" (click)="start('scope')" [attr.aria-label]="'Change the barangays of ' + u.name">Change</button> }</li>
              <li><span class="k">What they can do</span>
                <div class="v"><b>{{ opens() || 'Opens nothing yet' }}</b>@if (tag('pages')) {<span class="pill plain tone-gold upd">Updated</span>}
                  @if (roleGone()) { <span class="s">Their role isn't in Roles any more. What they can do was set for them alone.</span> }
                  @if (opens()) {
                    <button type="button" class="word in" (click)="showPages.set(!showPages())" [attr.aria-expanded]="showPages()">{{ showPages() ? 'Hide the pages' : 'Show the pages' }}</button>
                    @if (showPages()) {
                      <ul class="pages">@for (s of pageList(); track s.key) { <li><b>{{ s.label }}</b><span class="s">{{ s.pages }}</span>@if (s.note) { <span class="s warn">{{ s.note }}</span> }</li> }</ul>
                    }
                  }
                </div>
                @if (mayOpenPages()) { <a class="word" routerLink="/access/permissions" [queryParams]="{ person: u.person_id }" [attr.aria-label]="'Change what ' + u.name + ' can do'">Change</a> }</li>
              @if (book.mayReadOffices()) {
                <li><span class="k">Offices</span>
                  <div class="v"><b>{{ officeText().main }}</b>@for (s of officeText().small; track s) { <span class="s">{{ s }}</span> }
                    @if (book.officesError()) { <span class="s warn">{{ book.offices() ? "These couldn't be read again." : book.officesError() }} <button type="button" class="word in" (click)="book.readOffices()">Try again</button></span> }</div>
                  <a class="word" routerLink="/access/permissions/office-access" [queryParams]="{ person: u.person_id }" [attr.aria-label]="(mayGrant() && mayRevoke() ? 'Change' : 'See') + ' the offices of ' + u.name">{{ mayGrant() && mayRevoke() ? 'Change' : 'See' }}</a></li>
                <li><span class="k">Emergency contacts</span>
                  <div class="v"><b>{{ contactText().main }}</b>@if (contactText().small; as s) { <span class="s">{{ s }}</span> }
                    @if (area() === null) { <span class="s"><button type="button" class="word in" (click)="readArea()">Try again</button></span> }</div>
                  @if (seesContacts()) { <a class="word" routerLink="/access/permissions/operational" [queryParams]="{ person: u.person_id }" [attr.aria-label]="(book.superAdmin() ? 'Change' : 'See') + ' the emergency contacts of ' + u.name">{{ book.superAdmin() ? 'Change' : 'See' }}</a> }
                  @else if (mayLetThemSee()) { <button type="button" class="word" (click)="start('contacts')" [attr.aria-label]="'Let ' + u.name + ' see emergency contacts'">Change</button> }</li>
              }
              @if (mayReviews()) {
                <li><span class="k">Relief reviews</span>
                  <div class="v"><b>{{ reviews() ?? 'Couldn’t be read now' }}</b></div>
                  <a class="word" [routerLink]="['/access/admin-users', u.person_id, 'relief-intake-assignments']" [attr.aria-label]="'Change the relief reviews of ' + u.name">Change</a></li>
              }
              @if (mayHelpSignIn()) { <li><app-staff-password-help [user]="u" /></li> }
            </ul>
            @if (u.email && !mayHelpSignIn()) { <p class="quiet">Forgot their password? {{ book.superAdmin() ? "It can't be reset here yet. The system administrator can do it." : 'The Super Admin can help.' }}</p> }
          } @else if (mayReviews()) {
            <ul class="rows" [attr.aria-label]="'What ' + u.name + ' has'">
              <li><span class="k">Relief reviews</span>
                <div class="v"><b>{{ reviews() ?? 'Couldn’t be read now' }}</b></div>
                <a class="word" [routerLink]="['/access/admin-users', u.person_id, 'relief-intake-assignments']" [attr.aria-label]="'Change the relief reviews of ' + u.name">Change</a></li>
            </ul>
          }
          @if (u.super_admin && mayHelpSignIn()) { <ul class="rows" [attr.aria-label]="'How ' + u.name + ' signs in'"><li><app-staff-password-help [user]="u" /></li></ul> }
          @if (book.mayReadLog()) {
            <section class="last" aria-labelledby="au-did">
              <div class="lh"><h3 id="au-did">What they did last</h3>@if (did()?.length) { <a class="word" routerLink="/access/audit-log" [queryParams]="{ who: u.person_id }" [attr.aria-label]="'See all that ' + u.name + ' did'">See all</a> }</div>
              @if (did(); as list) {
                @if (list.length) { <ul>@for (d of list; track d.id) { <li><span>{{ d.text }}</span><time>{{ d.when }}</time></li> }</ul> }
                @else { <p class="quiet">{{ onlyLooked() ? 'They opened pages and records lately, and changed nothing.' : 'Nothing yet.' }}</p> }
              } @else if (did() === null) { <p class="quiet">This couldn't be read now. <button type="button" class="word in" (click)="readLog()">Try again</button></p> }
              @else { <p class="quiet">Reading…</p> }
              <a class="word hist" routerLink="/access/audit-log/history" [queryParams]="{ entity: 'staff_user', id: u.person_id }">History of this account</a>
            </section>
          }
        } @else if (missing()) {
          <p class="note1" role="status">That account isn't here any more. It may have been deleted.</p>
        } @else if (failed()) {
          <p class="say bad" role="alert">{{ failed() }} <button type="button" class="word in" (click)="again()">Try again</button></p>
        } @else { <p class="quiet" role="status">Reading this person…</p> }
      </div>

      @if (u(); as u) {
        @if (maySeeAs() || (u.disabled_at ? mayTurnOn() || mayRevoke() : mayTurnOff())) {
          <footer class="foot">
            @if (maySeeAs()) { <button type="button" class="btn" [disabled]="busy()" (click)="seeAs(u)" [attr.aria-label]="'See the portal as ' + u.name"><app-icon name="eye" [size]="16" />{{ access.switchingTo() === u.person_id ? 'Switching…' : 'See the portal as them' }}</button> }
            @if (!u.disabled_at) { @if (mayTurnOff()) { <button type="button" class="btn end" (click)="start('off')">Turn the account off</button> } }
            @else {
              @if (mayRevoke()) { <button type="button" class="btn danger" (click)="start('delete')">Delete the account</button> }
              @if (mayTurnOn()) { <button type="button" class="btn end" (click)="start('on')">Turn the account on</button> }
            }
          </footer>
        }
      }
    </section>

    @if (box(); as b) {
      <app-confirm-dialog [title]="boxTitle(b)" [confirmLabel]="unsure() ? 'Check again' : boxLabel(b)" [danger]="b.kind === 'delete'" [busy]="busy()" [disabled]="!unsure() && !!boxWaits()" (confirm)="run()" (cancel)="box.set(null)">
        @switch (b.kind) {
          @case ('name') {
            <label class="field full">Name<span class="req-mark" aria-hidden="true">*</span><input type="text" maxlength="120" autocomplete="off" aria-required="true" [value]="newName()" (input)="newName.set($any($event.target).value)" (keydown.enter)="enterName($event)" /></label>
            <p class="muted">This is the name colleagues see beside what they did.</p>
          }
          @case ('role') {
            @if (roleGroups().length) {
              <label class="field full">Role<span class="req-mark" aria-hidden="true">*</span><select aria-required="true" [value]="roleKey()" (change)="chooseRole($any($event.target).value)"><option value="">Choose a role</option>@for (g of roleGroups(); track g.office) { <optgroup [label]="g.office">@for (r of g.roles; track r.key) { <option [value]="r.key" [selected]="r.key === roleKey()">{{ r.title }}</option> }</optgroup> }</select></label>
            } @else if (book.rolesError()) { <p class="say bad" role="alert">The roles couldn't be read. {{ book.rolesError() }} <button type="button" class="word in" (click)="book.readRoles()">Try again</button></p> }
            @else { <p class="muted" role="status">Reading the roles…</p> }
            @if (toRole(); as to) {
              @if (to.key === b.was.role_key) { <p class="muted">{{ b.was.name }} has this role already.</p> }
              @else {
                @if (to.scope === 'barangay' && mayChangeScope()) {
                  <fieldset class="brs"><legend>Barangays<span class="req-mark" aria-hidden="true">*</span></legend>@for (x of barangays; track x) { <label class="opt"><input type="checkbox" [checked]="chosen().includes(x)" (change)="flip(x)" />{{ x }}</label> }</fieldset>
                }
                <dl class="plan">
                  @for (l of rolePlan(); track l.k) { <div><dt>{{ l.k }}</dt><dd>{{ l.v }}</dd></div> }
                </dl>
              }
            }
          }
          @case ('reset') {
            <p>{{ b.was.name }} gets exactly what the role {{ roleNow() }} gives.</p>
            <dl class="plan">@for (l of changeLines(resetChange()); track l.k) { <div><dt>{{ l.k }}</dt><dd>{{ l.v }}</dd></div> }</dl>
            <p class="muted">{{ resetScope(b.was) }} Their offices and emergency contacts stay. Where they have none yet, they get the role's.</p>
          }
          @case ('scope') {
            <label class="opt"><input type="radio" name="au-sc" [checked]="lgu()" (change)="lgu.set(true)" />Whole LGU</label>
            <label class="opt"><input type="radio" name="au-sc" [checked]="!lgu()" (change)="lgu.set(false)" />Only these barangays</label>
            @if (!lgu()) { <fieldset class="brs"><legend class="sr-only">Barangays</legend>@for (x of barangays; track x) { <label class="opt"><input type="checkbox" [checked]="chosen().includes(x)" (change)="flip(x)" />{{ x }}</label> }</fieldset> }
          }
          @case ('contacts') {
            <p>{{ b.was.name }} can't open emergency contacts now. Let them see the contacts? They can't change any.</p>
            <p class="muted">{{ contactsPlan() }}</p>
          }
          @case ('back') {
            @if (b.back; as w) {
              <p>{{ w.key ? b.was.name + ' gets the role ' + w.title + ' again' : b.was.name + ' goes back to no role' }}, with exactly the pages and barangays they had{{ w.at ? ' until ' + when(w.at) : '' }}.</p>
              <dl class="plan">@for (l of changeLines(backChange()); track l.k) { <div><dt>{{ l.k }}</dt><dd>{{ l.v }}</dd></div> }
                @if (!sameScope(w.scope, b.was.scope)) { <div><dt>Barangays</dt><dd>{{ scopeWords(w.scope) }}</dd></div> }
                <div><dt>Offices, contacts</dt><dd>{{ backSetup() ? 'As they were before too.' : 'What came with the role ' + roleNow() + ' goes with it. What was chosen for them stays.' }}</dd></div>
              </dl>
            }
          }
          @case ('off') {
            <p>{{ b.was.name }} is signed out at once and can't sign in until the account is turned on again. Their role, barangays and offices stay as they are.</p>
            @if (book.superAdmin()) {
              @if (started(); as s) { @if (s.length) { <p>They have {{ s.length === 1 ? 'one request' : s.length + ' requests' }} started: {{ refs(s) }}. {{ s.length === 1 ? 'It goes' : 'They go' }} back to the list, so a colleague can take over.</p> } }
              @else if (started() === null) { <p class="muted">The requests they started couldn't be looked up now. They are looked up again when you turn the account off.</p> }
              @else { <p class="muted" role="status">Looking for requests they started…</p> }
            } @else { <p class="muted">If a request they started stays in their name, the Super Admin can give it back to the list.</p> }
            @if (runsCenters()) { <p class="muted">Do they manage or approve an evacuation center? Then choose somebody else there, under Center readiness.</p> }
          }
          @case ('on') {
            <p>{{ b.was.name }} can sign in again, with the role and pages they had.{{ b.was.email ? '' : ' They have no email yet, so they still can’t sign in until the system administrator adds one.' }}</p>
          }
          @case ('delete') {
            <p>The account of {{ b.was.name }} is removed for good, with its role and what they could do. What they did stays in the Audit log.</p>
            <p>Their email can't be used for a new account. If they may come back, leave the account turned off instead.</p>
          }
        }
        @if (boxNote(); as n) { <p class="say" [class.bad]="n.kind === 'bad'" role="alert">{{ n.text }}</p> }
        @else if (boxWaits().trim(); as why) { <p class="muted" role="status">{{ why }}</p> }
      </app-confirm-dialog>
    }
  `,
  styles:
    FIELD_STYLES +
    `
    :host { display: contents; }
    .scrim { position: fixed; inset: 0; z-index: 39; background: rgb(15 23 42 / 0.28); }
    .panel { position: fixed; top: 0; right: 0; bottom: 0; z-index: 40; display: flex; flex-direction: column; width: min(440px, 100%); background: var(--white); box-shadow: var(--shadow-lift); font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .top { flex: none; display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); border-bottom: 1px solid var(--line); }
    .who { display: flex; align-items: flex-start; gap: var(--s-3); }
    .av { flex: none; width: var(--ctl-lg); height: var(--ctl-lg); border-radius: 50%; display: grid; place-items: center; background: var(--brand-100); color: var(--brand-700); font-size: var(--fs-md); font-weight: 600; }
    .wn { flex: 1; min-width: 0; } h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; line-height: 1.3; }
    .sub { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); min-height: var(--ctl-sm); color: var(--muted); } .mail { min-width: 0; }
    .pen, .shut { display: inline-grid; place-items: center; width: var(--ctl-sm); height: var(--ctl-sm); padding: 0; border: 0; border-radius: var(--r-pill); background: none; color: var(--brand-700); cursor: pointer; }
    .pen { margin: calc(-1 * var(--s-1)) 0 calc(-1 * var(--s-1)) var(--s-1); vertical-align: middle; } .shut { flex: none; color: var(--slate); }
    .pen:hover, .shut:hover { background: var(--brand-50); }
    h2 .upd { margin-left: var(--s-2); vertical-align: middle; }
    .body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-4); }
    .body > * { flex: none; margin: 0; }
    .note1, .quiet { margin: 0; color: var(--slate); } .quiet { color: var(--muted); }
    .say, .attn { margin: 0; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); line-height: 1.5; }
    .say.bad { background: var(--rose-50); color: var(--rose); }
    .attn { list-style: none; display: flex; flex-direction: column; gap: var(--s-2); }
    .rows { list-style: none; padding: 0; }
    .rows > li { display: grid; grid-template-columns: 8rem minmax(0, 1fr) auto; align-items: baseline; gap: 0 var(--s-2); padding: var(--s-2) 0; border-top: 1px solid var(--line); }
    .rows > li:last-child { border-bottom: 1px solid var(--line); }
    .k { color: var(--muted); } .v { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--s-2); min-width: 0; } .v:last-child { grid-column: 2 / -1; }
    .v b { font-weight: 500; font-size: var(--fs-md); color: var(--ink); }
    .s { flex: 1 1 100%; color: var(--muted); font-size: var(--fs-xs); line-height: 1.5; } .s.warn { color: var(--gold-800); }
    .word { min-height: var(--ctl-sm); padding: 0; border: 0; background: none; color: var(--brand-700); font: inherit; font-size: var(--fs-sm); font-weight: 500; text-decoration: none; text-align: left; cursor: pointer; }
    a.word { display: inline-flex; align-items: center; }
    .word:hover { text-decoration: underline; } .word.in { min-height: 0; font-size: inherit; text-decoration: underline; text-underline-offset: .15em; }
    .pages { list-style: none; flex: 1 1 100%; display: flex; flex-direction: column; gap: var(--s-2); margin: var(--s-2) 0 0; padding: 0; } .pages li { display: flex; flex-direction: column; } .pages b { font-size: var(--fs-sm); } .pages .s { flex: none; }
    .lh { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); } h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
    .last ul { list-style: none; margin: 0; padding: 0; } .last li { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3); padding: var(--s-1) 0; } .last time { flex: none; color: var(--muted); font-size: var(--fs-xs); }
    .foot { flex: none; display: flex; flex-wrap: wrap; gap: var(--s-2); padding: var(--s-3) var(--s-4); border-top: 1px solid var(--line); } .foot .btn { flex: 0 1 auto; } .foot .end { margin-left: auto; }
    .opt { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); } .opt input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--brand); }
    .brs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--s-3); margin: 0; padding: 0; border: 0; min-width: 0; } .brs legend { padding: 0; color: var(--slate); font-size: var(--fs-sm); }
    .plan { margin: 0; display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-sm); } .plan > div { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: var(--s-2); } .plan dt { color: var(--muted); } .plan dd { margin: 0; color: var(--ink); }
    @media (max-width: 480px), (pointer: coarse) { .word:not(.in), .opt { min-height: var(--ctl-lg); } .pen, .shut { width: var(--ctl-lg); height: var(--ctl-lg); } .foot .btn { flex: 1 1 auto; justify-content: center; } .foot .end { margin-left: 0; }
      /* The small words in a sentence: more to press for a finger, nothing moves. */
      .word.in { padding-block: var(--s-3); margin-block: calc(-1 * var(--s-3)); } }
    @media (max-width: 480px) { .rows > li { grid-template-columns: minmax(0, 1fr) auto; } .rows .k { order: 1; align-self: center; } .rows .word:not(.in) { order: 2; } .rows .v { order: 3; grid-column: 1 / -1; } }
  `,
})
export class AdminUserPanel {
  /** The person the address names (`?person=`), by the person's id or the account's. */
  readonly who = input.required<string>();
  /** A box to open at once, for a link that says what to change. */
  readonly change = input('');
  readonly closed = output<void>();

  protected readonly book = inject(StaffBook);
  private readonly memory = inject(RoleMemory);
  private readonly api = inject(ApiClient);
  protected readonly access = inject(AccessService);
  private readonly offices = inject(OfficeAccessApi);
  private readonly coord = inject(CoordinationApi);
  private readonly services = inject(ServicesApi);
  private readonly relief = inject(ReliefIntakeAssignmentApi);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);

  protected readonly badge = initials;
  protected readonly when = (at: string) => dayTime(at);
  protected readonly sameScope = sameScope;
  protected readonly scopeWords = (s: Scope) => (s === 'lgu' ? 'Whole LGU' : listed(s) || 'None');
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly u = computed(() => this.book.find(this.who()));

  // What was read about them, beside the account itself.
  protected readonly reading = signal(false);
  protected readonly failed = signal('');
  private readonly notThere = signal(false);
  private readonly readAt = signal<number | null>(null);
  protected readonly at = computed(() => Math.max(this.readAt() ?? 0, this.book.at() ?? 0) || null);
  /** Read on their own and in the whole list, and in neither. */
  protected readonly missing = computed(() => !this.u() && this.notThere() && (!!this.book.people() || !!this.book.error()));
  private readonly areaRead = signal<
    { scope: CoordinationScope | null; barangays: readonly { id: string; name: string }[] } | null | undefined
  >(undefined);
  /** Which contacts they see, in words: undefined while it is read, null when it can't be, '' for none. */
  protected readonly area = computed(() => {
    const read = this.areaRead();
    return read ? this.areaWords(read.scope, read.barangays) : read;
  });
  private readonly reviewing = signal<string | null | undefined>(undefined);
  protected readonly reviews = computed(() => (this.reviewing() === undefined ? 'Reading…' : this.reviewing()));
  protected readonly did = signal<{ id: string; text: string; when: string }[] | null | undefined>(undefined);
  protected readonly onlyLooked = signal(false);
  private readonly log = signal<readonly RoleEntry[] | null>(null);
  protected readonly started = signal<RequestRow[] | null | undefined>(undefined);
  protected readonly showPages = signal(false);
  private readonly updated = signal<ReadonlySet<AccountPart>>(new Set());

  // What is being changed.
  protected readonly msg = signal<Message | null>(null);
  protected readonly box = signal<Box | null>(null);
  protected readonly boxNote = signal<Message | null>(null);
  protected readonly busy = signal(false);
  /** The answer to a save got lost and the account couldn't be read either: the box looks again before it sends anything. */
  protected readonly unsure = signal(false);
  protected readonly newName = signal('');
  protected readonly roleKey = signal('');
  protected readonly lgu = signal(true);
  protected readonly chosen = signal<readonly string[]>([]);
  private away = false;
  private turnArea = 0;
  private turnLog = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.away = true));
    // The page asks before something chosen here is lost (Back, a link, another person from the search).
    typedPart(() => this.unsaved());
    let first = true,
      named = '';
    effect(() => {
      const who = this.who();
      untracked(() => who !== named && void this.open((named = who)));
    });
    effect(() => {
      if (!this.u() || !first) return;
      first = false;
      untracked(() => {
        this.details();
        this.startAsked(this.change());
      });
    });
  }

  // ---- What they may do here

  private readonly me = computed(() => this.access.current());
  /** Why nothing about this person can be changed here; '' when it can. */
  protected readonly locked = computed(() => {
    const u = this.u();
    if (!u) return '';
    if (u.super_admin)
      return (
        "The Super Admin opens everything, for every barangay and office. That can't be changed here." +
        (this.otherSuper() && !u.disabled_at ? ' When this person leaves, turn the account off below.' : '')
      );
    if (this.access.viewingAs()) return 'You are seeing the portal as someone else. Go back to your own view to change people.';
    if (u.person_id === this.me().id) return 'This is your own account. Ask another administrator if something has to change.';
    return notMyStaff(this.me(), u.scope);
  });
  protected readonly mayGrant = computed(() => !!this.u() && !this.locked() && this.book.may('Grant'));
  protected readonly mayRevoke = computed(() => !!this.u() && !this.locked() && this.book.may('Revoke'));
  /**
   * Decided 26 Dec 2026: one Super Admin can turn off and on the account of another, never their own, so someone who left the
   * municipality can't sign in any more and there is always one who can. A server that can't do it yet sends no `last_in_at`.
   */
  private readonly otherSuper = computed(() => {
    const u = this.u(),
      me = this.me();
    return !!u?.super_admin && !!me.superAdmin && u.person_id !== me.id && !this.access.viewingAs() && u.last_in_at !== undefined;
  });
  protected readonly mayTurnOff = computed(() => this.mayRevoke() || this.otherSuper());
  protected readonly mayTurnOn = computed(() => this.mayGrant() || this.otherSuper());
  /** Decided 26 Dec 2026: whoever changes accounts sees which ones nobody uses any more. '' when the server doesn't say. */
  protected readonly lastIn = computed(() => {
    const at = this.u()?.last_in_at;
    return at === undefined ? '' : at ? 'Last in the portal ' + dateTime(at) : 'Not in the portal yet since this is recorded';
  });
  private readonly mayPermissions = computed(() => canOpenSub(this.me(), 'access', 'permissions'));
  /**
   * Giving a role replaces their access, so the server asks for the Roles page and both Grant and Revoke on Permissions
   * (Milagros-Backend access/admin-routes.ts, access/admin.ts `applyRole`).
   */
  protected readonly mayApplyRole = computed(() => this.mayGrant() && this.mayRevoke() && this.book.mayReadRoles());
  /** Barangays are saved with what they can do (`PUT /staff/users/:id/grants`), which the server keeps for Permissions. */
  protected readonly mayChangeScope = computed(() => this.mayPermissions() && (this.mayGrant() || this.mayRevoke()));
  protected readonly mayOpenPages = this.mayChangeScope;
  protected readonly mayLetThemSee = computed(() => this.mayPermissions() && this.mayGrant());
  /**
   * Relief reviews (Milagros-Backend relief-intake/service.ts `control`/`assertAssignable`): nobody else's for the Super
   * Admin and nobody their own, except that the Super Admin may give themselves one (owner, 15 Dec 2026).
   */
  protected readonly mayReviews = computed(() => {
    const u = this.u(),
      me = this.me();
    if (!u || this.access.viewingAs() || !this.mayPermissions()) return false;
    return (
      (u.super_admin ? me.superAdmin && u.person_id === me.id : u.person_id !== me.id) &&
      (this.book.may('Grant') || this.book.may('Revoke'))
    );
  });
  /** The Super Admin, in their own view, can look at the portal as this person to check what they see. */
  protected readonly maySeeAs = computed(() => {
    const u = this.u();
    return !!u && this.book.superAdmin() && u.person_id !== this.me().id && !u.disabled_at;
  });

  /** The Super Admin gives them a way to choose a new password; without an email nobody signs in to the account. */
  protected readonly mayHelpSignIn = computed(() => this.maySeeAs() && !!this.u()?.email);

  // ---- What they have, in words

  private readonly role = computed(() => {
    const u = this.u();
    return u ? this.book.roleOf(u) : null;
  });
  protected readonly hasNoRole = computed(() => {
    const u = this.u();
    return !!u && noRole(u);
  });
  protected readonly roleNow = computed(() => {
    const u = this.u();
    return u ? roleName(u, this.role()) : '';
  });
  protected readonly roleOffice = computed(() => this.role()?.office?.trim() ?? '');
  /** The roles were read and theirs isn't one of them. */
  protected readonly roleGone = computed(() => !!this.u() && !this.hasNoRole() && !!this.book.roles() && !this.role());
  protected readonly scopeMain = computed(() => {
    const s = this.u()?.scope ?? 'lgu';
    if (s === 'lgu') return 'Whole LGU';
    return s.length > 4 ? s.length + ' barangays' : listed(s) || 'None yet';
  });
  protected readonly scopeAll = computed(() => {
    const s = this.u()?.scope ?? 'lgu';
    return s !== 'lgu' && s.length > 4 ? listed(s) : '';
  });
  private readonly sections = computed(() => {
    const u = this.u();
    return u ? pagesOf(tabsOf(u)) : [];
  });
  protected readonly opens = computed(() =>
    this.sections()
      .map((s) => s.label)
      .join(', '),
  );
  /** Against their role: null when there is none to compare with. */
  private readonly againstRole = computed(() => {
    const u = this.u(),
      grant = this.role()?.grant;
    return u && grant && !u.super_admin ? accessChange(grant, tabsOf(u)) : null;
  });
  protected readonly different = computed(() => {
    const d = this.againstRole();
    return d && !this.u()?.disabled_at ? differenceText(d) : '';
  });
  private readonly officeFacts = computed(() => {
    const u = this.u(),
      lists = this.book.offices();
    return u && lists && !u.super_admin ? officeSum(u, lists, this.role()) : null;
  });
  protected readonly pageList = computed(() => {
    const u = this.u(),
      needs = this.officeFacts()?.needs ?? [];
    const nowhere = !!u && u.scope !== 'lgu' && !u.scope.length;
    return this.sections().map((s) => ({
      key: s.key,
      label: s.label,
      pages: listed(s.pages),
      note:
        nowhere && !tabByKey(s.key)?.lguOnly
          ? 'No barangay yet, so there are no records for them.'
          : s.key === 'sakuna' && needs.length
            ? emptyLists(needs)
            : '',
    }));
  });
  /** Sections they open whose offices only the Super Admin sees. */
  private readonly unseen = computed(() => {
    const u = this.u(),
      seen = this.book.sections();
    return u ? DOMAINS.filter((d) => !seen.includes(d) && hasFunction({ superAdmin: false, tabs: tabsOf(u) }, d)).map((d) => d.label) : [];
  });
  protected readonly officeText = computed((): { main: string; small: string[] } => {
    const o = this.officeFacts();
    if (!o) return { main: this.book.officesError() ? "Couldn't be read now" : 'Reading…', small: [] };
    const names = o.held.map((h) => officeShortName(h.name)),
      hidden = this.unseen();
    const some = names.length > 3 ? names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more' : listed(names);
    const main = capital([some, o.every.length ? 'every office in ' + listed(o.every) : ''].filter(Boolean).join('; '));
    const small: string[] = [];
    const as = o.asRole === null ? '' : o.asRole ? ' As the role gives.' : ' Different from the role.';
    if (o.held.length) small.push('For ' + listed([...new Set(o.held.flatMap((h) => h.sections))]) + '.' + as);
    if (!main && !o.needs.length && !o.byRole.length && !hidden.length) small.push('They open no Sakuna list that goes by office.');
    if (o.byRole.length) small.push('The role gives no office for ' + listed(o.byRole) + ', on purpose.');
    if (o.waiting.length) small.push('Also set for ' + listed(o.waiting) + ", which they can't open.");
    if (hidden.length) small.push('Only the Super Admin sees their office for ' + listed(hidden) + '.');
    return { main: main || (o.needs.length ? 'None yet' : 'None'), small };
  });
  private readonly contactRights = computed(() => {
    const u = this.u();
    return u ? contactActions(tabsOf(u)) : [];
  });
  protected readonly seesContacts = computed(() => this.contactRights().includes('View'));
  protected readonly contactText = computed(() => {
    const have = this.contactRights(),
      area = this.area();
    if (!this.seesContacts()) {
      const role = this.role();
      if (!role) return { main: 'None', small: "They can't open them." };
      return {
        main: 'None',
        small: contactActions(role.grant).includes('View')
          ? 'Their role opens them, but not for this person.'
          : "Their role doesn't open them.",
      };
    }
    return {
      main: area === undefined ? 'Reading…' : area === null ? "Couldn't be read now" : area || 'None yet',
      small: contactActionWords(have) + '.',
    };
  });
  /** What needs doing, the most urgent first. */
  protected readonly notes = computed(() => {
    const u = this.u();
    if (!u || u.super_admin) return [];
    const out: string[] = [];
    if (u.disabled_at) out.push('Turned off since ' + fmtDate(u.disabled_at) + ". They can't sign in.");
    if (!u.email) out.push("No email yet, so they can't sign in. An email can't be added here yet. The system administrator can do it.");
    if (u.disabled_at) return out;
    if (!this.opens())
      out.push(
        this.hasNoRole()
          ? 'No role yet, so they open nothing. Give them one under Role.'
          : u.email
            ? 'They can sign in but open nothing.'
            : 'They also open nothing yet.',
      );
    else if (u.scope !== 'lgu' && !u.scope.length && this.sections().some((s) => !tabByKey(s.key)?.lguOnly))
      out.push('No barangay yet, so they see no records. Choose theirs under Barangays.');
    const needs = this.officeFacts()?.needs ?? [];
    if (needs.length) out.push(emptyLists(needs) + ' Choose one under Offices.');
    if (this.seesContacts() && this.area() === '')
      out.push(
        'They can open emergency contacts, but none are chosen for them yet. ' +
          (this.book.superAdmin() ? 'Choose them under Emergency contacts.' : 'The Super Admin does that.'),
      );
    return out;
  });
  protected tag(part: AccountPart) {
    return this.updated().has(part);
  }

  // ---- Reading

  private async open(id: string) {
    this.reading.set(true);
    this.failed.set('');
    this.notThere.set(false);
    try {
      const now = await this.book.read(id);
      this.notThere.set(!now);
      if (now) this.readAt.set(Date.now());
    } catch (e) {
      this.failed.set(describeError(e));
    } finally {
      this.reading.set(false);
    }
  }
  /** The round arrow: everything about this person again. What changed since is marked. */
  protected async again() {
    const was = this.u();
    this.msg.set(null);
    await this.open(this.who());
    const now = this.u();
    this.updated.set(new Set(was && now ? accountChanges(was, now) : []));
    if (this.failed() && now) this.msg.set({ kind: 'bad', text: "This person couldn't be read again. " + this.failed() });
    if (!now) return;
    void this.book.readOffices();
    this.details();
  }
  private details() {
    void this.readArea();
    void this.readReviews();
    void this.readLog();
  }
  /** Which contacts they see. The server writes down each look, so it is asked only for someone who can open contacts. */
  protected async readArea() {
    const u = this.u(),
      turn = ++this.turnArea;
    if (!u || u.super_admin || !this.book.mayReadOffices() || !this.seesContacts()) return;
    try {
      const [a, b] = await Promise.all([
        this.coord.assignment(u.person_id),
        this.coord.barangays().catch(() => ({ items: [] as { id: string; name: string }[] })),
      ]);
      if (turn === this.turnArea) this.areaRead.set({ scope: a.scope, barangays: b.items });
    } catch {
      if (turn === this.turnArea) this.areaRead.set(null);
    }
  }
  private areaWords(s: CoordinationScope | null, barangays: readonly { id: string; name: string }[]): string {
    const parts = s ? s.office_ids.length + s.barangay_ids.length + s.event_ids.length + s.centre_ids.length : 0;
    if (!s || (!s.lgu && !parts)) return '';
    if (s.lgu && !parts) return 'All contacts';
    const names = new Map((this.book.offices() ?? []).flatMap((l) => l.offices.map((o) => [o.id, officeShortName(o.name)] as const)));
    return capital(scopeWords({ ...s, lgu: false }, new Map(barangays.map((b) => [b.id, b.name] as const)), names));
  }
  private async readReviews() {
    const u = this.u();
    if (!u || !this.mayReviews()) return;
    try {
      const active = (await this.relief.control(u.person_id)).assignments.filter((a) => a.active);
      const all = active.some((a) => a.scope.kind === 'tulong_overall');
      const names = active.flatMap((a) => (a.scope.kind === 'program' ? [a.scope.program.label] : []));
      this.reviewing.set(all ? 'Every relief request' : listed(names) || 'None');
    } catch {
      this.reviewing.set(null);
    }
  }
  /** What they did last, and the changes of their role for Put back. Only for someone who can open the Audit log. */
  protected async readLog() {
    const u = this.u(),
      turn = ++this.turnLog;
    if (!u || !this.book.mayReadLog()) return;
    const read = <T>(query: Record<string, string | number>) => this.api.get<{ items: T[] }>('/staff/audit-log', { query });
    try {
      // Asked as the Audit log asks: the newest 50 entries of a busy person can be looks only (the look, 26 Dec 2026).
      let reads = 0;
      const own = (e: AuditEntry) => !e.action.startsWith('view_as'),
        log = await readOn(
          this.api,
          beginRead({ show: 'changes', who: u.person_id, kinds: [], from: '', to: '' }),
          (rows) => rows.filter(own).length >= 5 || reads++ >= 2,
        );
      if (turn !== this.turnLog) return;
      this.onlyLooked.set(log.looks);
      const people = new Map((this.book.people() ?? []).map((p) => [p.person_id, p.name] as const));
      this.did.set(
        log.rows
          .filter(own)
          .slice(0, 5)
          .map((e) => ({ id: e.id, text: auditSentence(e, { people, contacts: new Map() }), when: dayTime(e.at) })),
      );
    } catch {
      if (turn === this.turnLog) this.did.set(null);
    }
    if (u.super_admin) return;
    try {
      // More than the few changes looked at, since entries that gave the same role again are left out.
      const { items } = await read<RoleEntry>({ action: 'staff_user.role.apply', entity_id: u.person_id, limit: 20 });
      if (turn === this.turnLog) this.log.set(items);
    } catch {
      // Without the Audit log, Put back knows the changes made on this visit.
    }
  }
  /** What Put back offers now. Giving it back saves a role and their pages, so it needs what both of those need. */
  protected readonly backTo = computed(() => {
    const u = this.u();
    if (!u || !this.mayApplyRole() || !this.mayPermissions()) return null;
    return roleToPutBack(this.log() ?? this.memory.of(u.person_id), u, this.memory.undoneOf(u.person_id));
  });

  // ---- The boxes

  protected start(kind: BoxKind) {
    const u = this.u();
    if (!u || this.busy()) return;
    const back = kind === 'back' ? (this.backTo() ?? undefined) : undefined;
    this.msg.set(null);
    this.updated.set(new Set());
    this.boxNote.set(null);
    this.unsure.set(false);
    this.newName.set(u.name);
    // Nothing is chosen at first, so what the new role gives is read before it is given (owner, 19 Dec 2026).
    this.roleKey.set('');
    this.lgu.set(u.scope === 'lgu');
    this.chosen.set(u.scope === 'lgu' ? [] : u.scope);
    // The roles may have changed since this page was opened.
    if (kind === 'role') void this.book.readRoles();
    if (kind === 'off') void this.lookForStarted(u);
    this.box.set({ kind, was: u, first: u, back });
  }
  private startAsked(what: string) {
    if (what === 'name' && this.mayGrant()) this.start('name');
    if (what === 'role' && this.mayApplyRole()) this.start('role');
    if (what === 'barangays' && this.mayChangeScope()) this.start('scope');
  }
  /** What was typed or chosen in the open box and not saved. */
  private unsaved(): unknown {
    const b = this.box();
    if (b?.kind === 'name' && this.newName().trim() !== b.was.name) return this.newName();
    if (b?.kind === 'role' && this.roleKey()) return [this.roleKey(), this.chosen()];
    if (b?.kind === 'scope' && !sameScope(this.wanted(), b.was.scope)) return this.wanted();
    return null;
  }
  protected flip(b: string) {
    this.chosen.update((all) => (all.includes(b) ? all.filter((x) => x !== b) : [...all, b]));
  }
  private wanted(): Scope {
    return this.lgu() ? 'lgu' : [...this.chosen()];
  }
  protected chooseRole(key: string) {
    this.roleKey.set(key);
    this.boxNote.set(null);
  }
  protected enterName(e: Event) {
    e.preventDefault();
    if (!this.busy() && (this.unsure() || !this.boxWaits())) void this.run();
  }

  /** The roles under their office, by name, so "MDRRMO staff" is found under its office. */
  protected readonly roleGroups = computed(() => {
    const groups = new Map<string, StaffRole[]>();
    for (const r of this.book.roles() ?? []) {
      const office = r.office?.trim() || 'Other roles';
      groups.set(office, [...(groups.get(office) ?? []), r]);
    }
    return [...groups]
      .sort((a, b) => (a[0] === 'Other roles' ? 1 : b[0] === 'Other roles' ? -1 : a[0].localeCompare(b[0])))
      .map(([office, roles]) => ({ office, roles: roles.sort((a, b) => a.title.localeCompare(b.title)) }));
  });
  protected readonly toRole = computed(() => this.book.roles()?.find((r) => r.key === this.roleKey()) ?? null);

  /** A change of access in lines: what they lose first, since that is what somebody will miss. */
  protected changeLines(c: AccessChange | null): { k: string; v: string }[] {
    if (!c) return [];
    const inside = c.inside.length ? 'What they can do there changes in ' + listed(c.inside) + '.' : '';
    return [
      { k: 'Loses', v: c.loses.map((s) => sectionText(s)).join('; ') },
      { k: 'Gets', v: c.gets.map((s) => sectionText(s)).join('; ') },
      { k: 'Stays', v: [listed(c.stays), inside].filter(Boolean).join('. ') },
    ].filter((l) => l.v);
  }
  /** Everything the chosen role does to this person, before it is given. */
  protected readonly rolePlan = computed(() => {
    const to = this.toRole(),
      u = this.box()?.was;
    if (!to || !u) return [];
    const lines = this.changeLines(accessChange(tabsOf(u), to.grant ?? {}));
    if (!lines.length) lines.push({ k: 'Opens', v: 'Nothing: this role has no pages yet.' });
    if (to.scope !== 'barangay') lines.push({ k: 'Barangays', v: 'Whole LGU' });
    else if (!this.mayChangeScope()) {
      const after = scopeAfterRole(u.scope, 'barangay');
      lines.push({
        k: 'Barangays',
        v: after.length ? this.scopeWords(after) + ', as now' : 'None yet: ask the Super Admin to choose them.',
      });
    }
    const offices = this.officesOf(to, u);
    if (offices) lines.push({ k: 'Offices', v: offices });
    lines.push({ k: 'Contacts', v: this.contactsOf(to, u) });
    return lines;
  });
  /**
   * Whose records they work on in Sakuna with this role, by the rule of the save (core/office-fill.ts): an office that was
   * chosen for them stays, so the role's isn't promised there (26 Dec 2026).
   */
  private officesOf(to: StaffRole, u: StaffAccount): string {
    const lists = this.book.offices(),
      from = this.before(u),
      opens = (d: DomainSpec) => hasFunction({ superAdmin: false, tabs: to.grant ?? {} }, d);
    if (!lists) return '';
    const by = new Map<string, string[]>(),
      kept = new Map<string, string[]>(),
      then = { ...u, disabled_at: null, person: { tabs: to.grant ?? {} } },
      none: string[] = [],
      byRole: string[] = [],
      put = (where: Map<string, string[]>, name: string, d: DomainSpec) => where.set(name, [...(where.get(name) ?? []), d.label]);
    for (const { d, offices, holdings } of lists.filter((l) => opens(l.d))) {
      const { ids, asRole } = officesAfter(to, from, d, offices, holdings.get(u.person_id)?.office_ids ?? []),
        gives = roleGives(to, d, offices) ?? [];
      if (!ids.length) (officeState(then, d, undefined, to) === 'by-role' ? byRole : none).push(d.label);
      else {
        const all = offices.length > 1 && ids.length === offices.length,
          name = all ? 'every office' : listed(offices.filter((o) => ids.includes(o.id)).map((o) => officeShortName(o.name)));
        put(asRole || ids.every((id) => gives.includes(id)) ? by : kept, name, d);
      }
    }
    const hidden: string[] = [];
    for (const d of DOMAINS.filter((d) => !this.book.sections().includes(d) && opens(d)))
      // The two MDRRMO roles bring their office there too, whoever gives them: nobody is sent to the Super Admin for it.
      if (comesAlone(to, d, from)) put(by, officeShortName(to.office ?? ''), d);
      else hidden.push(d.label);
    const words = (m: Map<string, string[]>) =>
      [...m].map(([name, where]) => (name || 'an office no longer listed') + ' for ' + listed(where)).join('; ');
    return [
      capital(words(by)),
      kept.size ? 'Kept, set for them only: ' + words(kept) : '',
      none.length ? 'None for ' + listed(none) + ': choose one afterwards, under Offices' : '',
      byRole.length ? 'The role gives no office for ' + listed(byRole) + ', on purpose' : '',
      hidden.length ? 'The Super Admin sets ' + listed(hidden) : '',
    ]
      .filter(Boolean)
      .map((s) => s + '.')
      .join(' ');
  }
  /**
   * Which contacts they see with this role, by the rule of the save: those that came with the role they have go with it, chosen
   * ones stay, and only the Super Admin gives others (26 Dec 2026: the box said "stay" about contacts that went).
   */
  private contactsOf(to: StaffRole, u: StaffAccount): string {
    const lists = this.book.offices() ?? [],
      names = new Map(lists.flatMap((l) => l.offices.map((o) => [o.id, officeShortName(o.name)] as const))),
      acts = contactActions(to.grant),
      now = this.area() || '',
      read = this.areaRead(),
      from = this.before(u),
      come = !!from && !!read && givesContacts(from, u.scope, lists[0]?.offices ?? [], read.barangays, read.scope),
      keep = this.book.superAdmin() && (to.contacts || come) ? '' : now;
    // The two MDRRMO roles bring every contact by themselves, whoever gives them.
    if (acts.includes('View') && !keep && !this.book.superAdmin() && (to.contacts || !givesEveryContact(to)))
      return contactActionWords(acts) + '; the Super Admin chooses which ones.';
    return roleContactsText({ ...to, office: officeShortName(to.office ?? ''), contacts: keep ? null : to.contacts }, names, keep);
  }
  protected readonly resetChange = computed(() => {
    const u = this.box()?.was,
      grant = this.role()?.grant;
    return u && grant ? accessChange(tabsOf(u), grant) : null;
  });
  protected resetScope(u: StaffAccount): string {
    const after = scopeAfterRole(u.scope, this.role()?.scope);
    if (sameScope(after, u.scope)) return 'Their barangays stay.';
    return after === 'lgu'
      ? 'They work for the whole LGU then, as the role does.'
      : 'They have no barangays after this: choose them under Barangays.';
  }
  protected readonly backChange = computed(() => {
    const b = this.box();
    return b?.back ? accessChange(tabsOf(b.was), b.back.tabs) : null;
  });
  protected readonly backSetup = computed(() => {
    const b = this.box();
    return b?.back ? this.memory.setupBefore(b.was.person_id, b.back, b.first.role_key) : null;
  });
  protected contactsPlan(): string {
    if (!this.book.superAdmin()) return 'Which contacts they see is chosen by the Super Admin afterwards.';
    const office = officeShortName(this.roleOffice());
    return office
      ? 'They see the contacts of ' +
          office +
          (this.u()?.scope === 'lgu' ? '.' : ' in their barangays.') +
          ' You can change that afterwards.'
      : 'Choose afterwards which contacts they see: their role has no office to go by.';
  }
  /** They may stand as manager or approver on a center; only the center's own page knows. */
  protected readonly runsCenters = computed(() => {
    const u = this.box()?.was;
    return !!u && !!tabsOf(u)['sakuna']?.subs.some((s) => s.startsWith('centre-'));
  });

  protected boxTitle(b: Box): string {
    const n = b.was.name;
    const titles: Record<BoxKind, string> = {
      name: 'Change the name',
      role: noRole(b.was) ? 'Give ' + n + ' a role' : 'Change the role of ' + n,
      reset: 'Back to the role?',
      scope: 'Barangays of ' + n,
      contacts: 'Let ' + n + ' see emergency contacts?',
      back: 'Put back what ' + n + ' had?',
      off: 'Turn off the account of ' + n + '?',
      on: 'Turn on the account of ' + n + '?',
      delete: 'Delete the account of ' + n + '?',
    };
    return titles[b.kind];
  }
  protected boxLabel(b: Box): string {
    const labels: Record<BoxKind, string> = {
      name: 'Save the name',
      role: 'Give the role',
      reset: 'Back to the role',
      scope: 'Save barangays',
      contacts: 'Let them see',
      back: 'Put back',
      off: 'Turn off',
      on: 'Turn on',
      delete: 'Delete the account',
    };
    return labels[b.kind];
  }
  /** Why the box can't be saved yet; '' when it can. It stands above the grey button. */
  protected readonly boxWaits = computed(() => {
    const b = this.box();
    if (b?.kind === 'name') {
      const name = this.newName().trim();
      return !name ? 'Type a name.' : name === b.was.name ? 'Nothing changed yet.' : '';
    }
    if (b?.kind === 'role') {
      const to = this.toRole();
      if (!to) return this.book.roles()?.length ? 'Choose a role to see what changes.' : ' ';
      if (to.key === b.was.role_key) return ' ';
      return to.scope === 'barangay' && this.mayChangeScope() && !this.chosen().length ? 'Tick at least one barangay.' : '';
    }
    if (b?.kind === 'scope') {
      const want = this.wanted(),
        c = scopeChange(b.was.scope, want);
      if (want !== 'lgu' && !want.length) return 'Tick at least one barangay.';
      if (sameScope(want, b.was.scope)) return 'Nothing changed yet.';
      if (c.adds && !this.mayGrant()) return 'You can take barangays away, not add them. Ask the Super Admin to add one.';
      if (c.removes && !this.mayRevoke()) return 'You can add barangays, not take them away. Ask the Super Admin to take one away.';
    }
    return '';
  });

  // ---- Saving

  protected async run() {
    const b = this.box();
    if (!b || this.busy()) return;
    this.busy.set(true);
    this.boxNote.set(null);
    try {
      const todo: Record<BoxKind, (b: Box) => Promise<void>> = {
        name: (x) => this.saveName(x),
        role: (x) => this.giveRole(x),
        reset: (x) => this.backToRole(x),
        scope: (x) => this.saveScope(x),
        contacts: (x) => this.letThemSee(x),
        back: (x) => this.putBack(x),
        off: () => this.turnOff(),
        on: () => this.turnOn(),
        delete: (x) => this.remove(x),
      };
      await todo[b.kind](b);
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Sends one change and makes sure what became of it. A lost answer is never called a failure, nor somebody else's change:
   * the account is read again and says whether it was saved. When it can't be read either, the box says that nobody knows
   * and stays open, and its button looks again before anything is sent a second time.
   */
  private async save(send: (was: StaffAccount) => Promise<StaffAccount | null>, done: (now: StaffAccount) => boolean): Promise<Saved> {
    const was = this.box()?.was;
    if (!was) return 'no';
    let lost = this.unsure(),
      missing = false;
    if (!lost)
      try {
        const now = await send(was);
        if (!now) return 'gone';
        return this.saved(now);
      } catch (e) {
        lost = noAnswer(e);
        missing = e instanceof ApiError && e.status === 404;
        if (!lost && !missing && !(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) {
          this.boxNote.set({ kind: 'bad', text: this.leftover(e) ?? describeError(e, LABELS) });
          return 'no';
        }
      }
    let now: StaffAccount | null;
    try {
      now = await this.book.read(was.id);
    } catch {
      this.unsure.set(lost);
      const text = lost
        ? "We don't know if it was saved: the connection dropped. Check again once you are back online."
        : "It wasn't saved: this account was changed meanwhile, and it couldn't be read again. Try again.";
      this.boxNote.set({ kind: 'bad', text });
      return 'no';
    }
    this.unsure.set(false);
    if (!now) return 'gone';
    if (done(now)) return this.saved(now);
    const fresh = now,
      parts = accountChanges(was, now);
    this.updated.set(new Set(parts));
    this.box.update((b) => b && { ...b, was: fresh, first: b.first === b.was ? fresh : b.first });
    if (missing) return 'no-role';
    const who = parts.length ? 'Someone else changed ' + changeWords(parts) + ' just now. ' : '';
    this.boxNote.set(
      lost
        ? { kind: 'bad', text: who + "It wasn't saved. Try again." }
        : { kind: 'warn', text: (who || 'Someone else saved this account just now. ') + 'Look at it once more, then save again.' },
    );
    return 'no';
  }
  private saved(now: StaffAccount): Saved {
    this.book.put(now);
    this.box.update((b) => b && { ...b, was: now });
    return { now };
  }
  /** After a save that didn't end in "saved": the account or the role is gone, or the box says why. */
  private stopped(r: Exclude<Saved, { now: StaffAccount }>) {
    if (r === 'no-role') {
      void this.book.readRoles();
      this.roleKey.set('');
      this.boxNote.set({ kind: 'bad', text: 'That role no longer exists. Choose another role.' });
    }
    if (r === 'gone') {
      this.notThere.set(true);
      this.box.set(null);
      this.msg.set({ kind: 'bad', text: "It wasn't saved: someone else deleted this account." });
    }
  }
  /** Saved, with everything that belongs to it. The message stands in the panel, or in a corner when it was left meanwhile. */
  private finish(text: string, left = '') {
    const all = left && !text.includes(left) ? text + ' ' + left : text;
    this.box.set(null);
    this.updated.set(new Set());
    void this.book.readOffices();
    if (this.away) {
      if (left) this.toasts.info(all);
      else this.toasts.success(all);
      return;
    }
    this.msg.set({ kind: left ? 'warn' : 'ok', text: all });
    this.details();
  }

  private async saveName({ was }: Box) {
    const name = this.newName().trim();
    const r = await this.save(
      (u) => this.api.patch<StaffAccount>(pathOf(u), { name, expected_version: u.version }),
      (u) => u.name === name,
    );
    if (typeof r === 'string') this.stopped(r);
    else this.finish(was.name + ' is now called ' + r.now.name + '.');
  }

  private async giveRole({ was }: Box) {
    const to = this.toRole();
    if (!to) return;
    const scope: Scope = to.scope === 'barangay' && this.mayChangeScope() ? [...this.chosen()] : scopeAfterRole(was.scope, to.scope);
    let r = await this.save(
      (u) => postApplyRole(this.api, u.id, to.key, u.version, barangaysWithRole(this.me(), to.scope, scope)),
      (u) => u.role_key === to.key && u.version > was.version,
    );
    // An older server gives the role without the barangays: then they are saved on their own.
    if (typeof r !== 'string' && !sameScope(r.now.scope, scope) && this.mayChangeScope()) r = await this.saveAccess(r.now, scope);
    if (typeof r === 'string') return this.stopped(r);
    const s = await this.setUp(r.now, to, { from: this.before(was) });
    this.memory.add(was.person_id, {
      at: new Date().toISOString(),
      before: { role: was.role, roleKey: was.role_key, scope: was.scope, tabs: structuredClone(tabsOf(was)) },
      after: { role: to.title, roleKey: to.key },
      setup: s.before,
    });
    this.finish(was.name + ' now has the role ' + to.title + '.' + this.sees(r.now) + (s.words ? ' ' + s.words : ''), s.left);
  }
  private async backToRole({ was }: Box) {
    const role = this.role();
    if (!role) return this.stopped('no-role');
    const r = await this.save(
      (u) => postApplyRole(this.api, u.id, role.key, u.version),
      (u) => u.role_key === role.key && nothingChanges(accessChange(role.grant ?? {}, tabsOf(u))),
    );
    if (typeof r === 'string') return this.stopped(r);
    const s = await this.setUp(r.now, role, { onlyEmpty: true });
    this.finish(
      was.name + ' has exactly what the role ' + role.title + ' gives.' + this.sees(r.now) + (s.words ? ' ' + s.words : ''),
      s.left,
    );
  }
  /** Barangays and pages in one save. With `refused` it goes on without what the server doesn't take any more, and names it there. */
  private saveAccess(u: StaffAccount, scope: Scope, tabs = tabsOf(u), refused?: string[]) {
    let want = tabs;
    return this.save(
      async (x) => {
        for (;;)
          try {
            return await this.api.put<StaffAccount>(pathOf(x) + '/grants', { scope, tabs: want, expected_version: x.version });
          } catch (e) {
            const what = refused && e instanceof ApiError ? grantLeftover(e.code, e.details) : null,
              rest = what ? withoutRefused(want, (e as ApiError).details) : null;
            if (!what || !rest) throw e;
            refused!.push(what);
            want = rest;
          }
      },
      (x) => sameScope(x.scope, scope) && sameTabs(tabsOf(x), want),
    );
  }
  private async saveScope({ was }: Box) {
    const scope = this.wanted(),
      r = await this.saveAccess(was, scope);
    if (typeof r === 'string') return this.stopped(r);
    let words = '';
    try {
      // The contacts they see in the old barangays go along to the new ones (26 Dec 2026: they saw none afterwards).
      words = await moveContacts(this.coord, this.whoOf(r.now), was.scope, this.book.superAdmin());
    } catch (e) {
      words =
        "Their emergency contacts couldn't be looked at (" +
        describeError(e).replace(/\.$/, '') +
        '): check them under Emergency contacts.';
    }
    this.finish('Barangays saved: ' + this.scopeWords(r.now.scope) + '.' + this.sees(r.now) + (words ? ' ' + words : ''));
  }
  /** Contacts to look at only, and which ones, in one go: seeing the page without a contact in it helps nobody. */
  private async letThemSee({ was }: Box) {
    const { tabs } = withContactAction({ tabs: tabsOf(was) }, 'View', true);
    const r = await this.save(
      (u) => this.api.put<StaffAccount>(pathOf(u) + '/grants', { scope: u.scope, tabs, expected_version: u.version }),
      (u) => contactActions(tabsOf(u)).includes('View'),
    );
    if (typeof r === 'string') return this.stopped(r);
    const role = this.role();
    let words = '';
    try {
      const offices = this.book.offices()?.[0]?.offices;
      words = await fillContactsFromRole(
        this.coord,
        this.whoOf(r.now),
        role?.office ?? '',
        role?.contacts ?? null,
        false,
        this.book.superAdmin(),
        { key: role?.key, offices },
      );
    } catch (e) {
      words = "Which ones couldn't be saved (" + describeError(e).replace(/\.$/, '') + '): choose them under Emergency contacts.';
    }
    this.finish(was.name + ' can open emergency contacts, to look only.' + this.sees(r.now) + (words ? ' ' + words : ''));
  }

  /**
   * Put back gives back the role before the last change with exactly the pages and barangays there were then, and the
   * offices and contacts as well. It can take up to three saves: each is checked, and when one doesn't get through the box
   * stays open and goes on from there.
   */
  private async putBack(b: Box) {
    const back = b.back;
    if (!back) return;
    if (back.key && !this.book.roles() && !(await this.book.readRoles())) {
      this.boxNote.set({ kind: 'bad', text: "The roles couldn't be read, so nothing was changed. Try again." });
      return;
    }
    let role = this.book.roles()?.find((r) => r.key === back.key) ?? null,
      now = b.was;
    if (role && now.role_key !== role.key) {
      const { key, scope } = role;
      const r = await this.save(
        (u) => postApplyRole(this.api, u.id, key, u.version, barangaysWithRole(this.me(), scope, back.scope)),
        (u) => u.role_key === key,
      );
      // The role was deleted a moment ago: it is given back by its title, with the pages they had.
      if (r === 'no-role') {
        role = null;
        now = this.box()?.was ?? now;
      } else if (typeof r === 'string') return this.stopped(r);
      else now = r.now;
    }
    // A program that was removed since is refused with everything else they had. The rest is given back, and the message names
    // it: it stopped here with the role given back, but neither the pages nor the offices (26 Dec 2026).
    const refused: string[] = [];
    if (!sameScope(now.scope, back.scope) || !sameTabs(tabsOf(now), back.tabs)) {
      const r = await this.saveAccess(now, back.scope, back.tabs, refused);
      if (typeof r === 'string') return this.stopped(r);
      now = r.now;
    }
    const title = back.title || 'Custom';
    if (!role && (now.role_key || now.role !== title)) {
      const r = await this.save(
        (u) => this.api.patch<StaffAccount>(pathOf(u), { role_title: title, expected_version: u.version }),
        (u) => u.role === title && !u.role_key,
      );
      if (typeof r === 'string') return this.stopped(r);
      now = r.now;
    }
    const first = this.box()?.first ?? b.first,
      s = await this.setUp(now, role ?? {}, {
        from: this.before(first),
        remembered: this.memory.setupBefore(first.person_id, back, first.role_key),
      });
    this.memory.putBack(first.person_id, back, first.role_key);
    const not = refused.length ? "Couldn't be given back, as the portal doesn't take it now: " + listed(refused) + '.' : '';
    this.finish(
      now.name +
        (noRole(now)
          ? ' has the pages and barangays from before again.'
          : ' has the role ' + roleName(now, role) + ' again, with the pages and barangays they had.') +
        this.sees(now) +
        (not ? ' ' + not : '') +
        (s.words ? ' ' + s.words : ''),
      not || s.left,
    );
  }

  private async turnOff() {
    const r = await this.save(
      (u) => this.api.patch<StaffAccount>(pathOf(u), { disabled: true, expected_version: u.version }),
      (u) => !!u.disabled_at,
    );
    if (typeof r === 'string') return this.stopped(r);
    const work = this.book.superAdmin() ? await this.giveWorkBack(r.now) : { done: '', left: '' };
    this.finish('The account of ' + r.now.name + ' is turned off, and they are signed out.' + work.done, work.left);
  }
  private async turnOn() {
    const r = await this.save(
      (u) => this.api.patch<StaffAccount>(pathOf(u), { disabled: false, expected_version: u.version }),
      (u) => !u.disabled_at,
    );
    if (typeof r === 'string') return this.stopped(r);
    // Offices are refused for an account that is off: a role given meanwhile brings them now.
    const role = this.role(),
      s = role ? await this.setUp(r.now, role, { onlyEmpty: true }) : { words: '', left: '' };
    this.finish('The account of ' + r.now.name + ' is turned on.' + (s.words ? ' ' + s.words : ''), s.left);
  }
  private async remove({ was }: Box) {
    const r = await this.save(
      async (u) => {
        await this.api.delete(pathOf(u), { query: { expected_version: u.version } });
        return null;
      },
      () => false,
    );
    if (r !== 'gone') return typeof r === 'string' ? this.stopped(r) : undefined;
    this.book.remove(was.id);
    this.box.set(null);
    this.toasts.success('The account of ' + was.name + ' is deleted.');
    this.closed.emit();
  }

  /** The open requests they started and nobody else can go on with. */
  private async startedBy(u: StaffAccount): Promise<RequestRow[]> {
    const out: RequestRow[] = [];
    for (const kind of ['tulong', 'dokyu']) {
      let cursor: string | undefined;
      for (let page = 0; page < 25; page++) {
        const r: { items: RequestRow[]; next_cursor?: string | null } = await this.services.requests({
          kind,
          status: 'open',
          limit: 200,
          cursor,
        });
        out.push(...r.items.filter((x) => x.claimed_by_user_id === u.id));
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
    }
    return out;
  }
  private async lookForStarted(u: StaffAccount) {
    this.started.set(undefined);
    if (!this.book.superAdmin()) return;
    this.started.set(await this.startedBy(u).catch(() => null));
  }
  protected refs(rows: readonly RequestRow[]): string {
    const all = rows.map((r) => r.reference_no);
    return all.length > 4 ? all.slice(0, 3).join(', ') + ' and ' + (all.length - 3) + ' more' : listed(all);
  }
  /**
   * What they had started goes back to the list. From 26 Dec 2026 the server does that itself when the account is turned off;
   * with an older one it is done here, and only the Super Admin can do it for someone else.
   */
  private async giveWorkBack(u: StaffAccount): Promise<{ done: string; left: string }> {
    const before = this.started() ?? [];
    let rows: RequestRow[];
    try {
      rows = await this.startedBy(u);
    } catch {
      return { done: '', left: "The requests they started couldn't be looked up, so those are still in their name." };
    }
    const still: RequestRow[] = [];
    for (const r of rows)
      try {
        await this.api.post('/staff/requests/' + encodeURIComponent(r.id) + '/unclaim', { force: true });
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'REQUEST_CLOSED')) still.push(r);
      }
    const n = before.filter((b) => !rows.some((r) => r.id === b.id)).length + rows.length - still.length;
    return {
      done: n ? ' ' + (n === 1 ? 'One request they had started is' : n + ' requests they had started are') + ' back in the list.' : '',
      left: still.length ? 'Still in their name: ' + this.refs(still) + '. Open each one and give it back.' : '',
    };
  }

  private sees(u: StaffAccount) {
    return u.disabled_at ? '' : SEES;
  }
  private whoOf(u: StaffAccount) {
    return { personId: u.person_id, tabs: tabsOf(u), scope: u.scope, disabled: !!u.disabled_at };
  }
  /** The role they had, with their access then: what came with it goes with it. Null when there was none. */
  private before(u: StaffAccount): RoleBefore | null {
    const role = this.book.roleOf(u);
    return role && { ...role, tabs: tabsOf(u), scope: u.scope };
  }
  /** Offices and emergency contacts follow the role. A failure there never undoes the role; the words say what is left. */
  private async setUp(u: StaffAccount, role: RoleSetup, how: Omit<SetUp, 'superAdmin'>) {
    try {
      return await setUpRole({ offices: this.offices, coord: this.coord }, this.whoOf(u), role, {
        superAdmin: this.book.superAdmin(),
        ...how,
      });
    } catch (e) {
      const left =
        "Their offices and emergency contacts couldn't be set (" + describeError(e).replace(/\.$/, '') + '). Set them on their pages.';
      return { words: left, left, before: null };
    }
  }
  /**
   * A save the server refused because their access still names something the portal no longer has (seen live 20 Dec 2026: a
   * removed Tulong program). Back to the role takes such a leftover off on every server, so say so.
   */
  private leftover(e: unknown): string | null {
    const what = e instanceof ApiError ? grantLeftover(e.code, e.details) : null;
    return what
      ? 'What they can do still includes ' +
          what +
          ', which is no longer in the portal, so nothing can be saved yet. Press Cancel, then Back to the role: that takes it off. Then try again.'
      : null;
  }

  protected async seeAs(u: StaffAccount) {
    this.busy.set(true);
    this.access.rememberViewAsReturn('/access/admin-users?person=' + encodeURIComponent(u.person_id));
    try {
      await this.access.viewAs(u.person_id);
      void this.router.navigateByUrl('/');
    } catch (e) {
      this.msg.set({ kind: 'bad', text: "The view couldn't be switched. " + describeError(e) });
    } finally {
      this.busy.set(false);
    }
  }
  protected leave() {
    if (!this.busy()) this.closed.emit();
  }
}
