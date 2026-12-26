import { Component, computed, inject, input, linkedSignal, model, output } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { type Holder, RoleBehind } from '../../core/role-behind';
import { type GiveTo, RoleGiving } from '../../core/role-give';
import { people, someNames } from '../../core/role-rules';
import type { RoleRecord } from '../../core/roles-api';
import { Icon } from '../../core/ui';
import { BOARD_STYLES } from '../board/board-kit';
import { TABLE_STYLES, TableFoot } from '../board/table-tools';
import { GiveProgress } from './give-progress';
import { RoleGiveTo } from './role-give-to';

const PAGE_SIZE = 10;

/**
 * A role's People (R5, R19, R28, 26 Dec 2026): who holds it, who has something else than it gives now, and the one place where it
 * is given: again to those who are behind, in one press, or to somebody new. The page around it does the giving
 * (`RoleGiving`), so it goes on when another tab is opened.
 */
@Component({
  selector: 'app-role-people',
  imports: [GiveProgress, Icon, RoleGiveTo, RouterLink, TableFoot],
  template: `
    <section class="bcard" aria-label="People with this role">
      @if (ours() && giving.rows().length) { <app-give-progress [role]="role().title" (done)="giving.clear()" /> }
      @if (giveOpen() && mayGive() && !giving.busy()) {
        <app-role-give-to [role]="role()" [roles]="roles()" [names]="names()" [officeList]="officeList()" [unsaved]="unsaved()" [(chosen)]="chosen" (cancel)="close()" (give)="start($event)" />
      } @else {
        <div class="bhead">
          <p class="lead">{{ lead() }}</p>
          @if (mayGive() && !giving.busy()) {
            <button type="button" class="btn" id="give-new" [class.primary]="!again().length" [disabled]="unsaved()" (click)="giveOpen.set(true)"><app-icon name="plus" [size]="16" />Give this role to…</button>
          }
        </div>
        @if (unsaved() && mayGive()) { <p class="why">People get the role as it is saved. Save or discard the changes first.</p> }
        @if (behind.problem() && mayName()) { <p class="note bad" role="alert">{{ behind.problem() }} <button type="button" class="btn small" [disabled]="behind.reading()" (click)="behind.readEveryone()">Try again</button></p> }
        @if (behind.unread() && mayName()) { <p class="note bad" role="status">Their offices or emergency contacts couldn't be read, so a difference there isn't shown here. <button type="button" class="btn small" (click)="behind.readSetup(role())">Try again</button></p> }
        @if (again().length && mayGive() && !giving.busy()) {
          <div class="strip">
            <p>Whoever is ticked gets exactly what the role gives now: pages and actions, offices and emergency contacts. What is only theirs goes.@if (bare()) {<b> {{ bare() }}</b>}</p>
            <button type="button" class="btn primary" [disabled]="!ticked().length || unsaved() || behind.comparing()" (click)="giveAgain()">{{ againText() }}</button>
          </div>
        }
      }
      @if (holders().length) {
        <div class="scroll-x">
          <table class="blist tlist as-cards wide folk"><caption class="sr-only">People with the role {{ role().title }}</caption>
            <thead><tr><th>Name</th><th>Barangays</th><th>What they have</th><th class="tgo"><span class="sr-only">Open</span></th></tr></thead>
            <tbody>
              @for (h of shown(); track h.id) {
                <tr class="go" (click)="open(h.id)">
                  <td data-label="Name">
                    <span class="one">
                      @if (h.can && mayGive()) { <label class="ck" (click)="$event.stopPropagation()"><input type="checkbox" [checked]="on(h)" [disabled]="giving.busy()" (change)="tick(h)" /><span class="sr-only">Give it to {{ h.name }} again</span></label> }
                      <span><a class="rowpick" routerLink="/access/admin-users" [queryParams]="{ person: h.id }" (click)="$event.stopPropagation()"><span class="t">{{ h.name }}</span></a><span class="s">{{ h.email || 'No email yet' }}</span></span>
                    </span>
                  </td>
                  <td data-label="Barangays">{{ h.places }}</td>
                  <td data-label="What they have" [class.warn]="!!h.behind">{{ h.behind ? h.behind.words : 'As the role' }}@if (h.off) {<b> · Account off</b>}</td>
                  <td class="tgo"><span aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (holders().length > size) { <app-table-foot [total]="holders().length" [size]="size" label="Pages of people" [page]="page()" (pageChange)="page.set($event)" /> }
      }
    </section>
  `,
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    :host { min-width: 0; }
    .lead { margin: 0; flex: 1 1 18rem; color: var(--ink); }
    .why { margin: 0; font-size: var(--fs-sm); color: var(--gold-800); }
    .strip { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--gold-50); }
    .strip p { margin: 0; flex: 1 1 20rem; font-size: var(--fs-sm); color: var(--gold-800); } .strip b { font-weight: 500; }
    .folk th, .folk td { text-align: left; }
    .folk th:nth-child(1) { width: 36%; } .folk th:nth-child(2) { width: 24%; }
    .folk :is(th, td):first-child { padding-left: var(--s-2); }
    .folk td { overflow-wrap: anywhere; }
    .folk td b { font-weight: 500; color: var(--slate); }
    .folk .warn { color: var(--gold-800); }
    .folk .tgo span { visibility: visible; color: var(--muted); }
    .one { display: flex; align-items: center; gap: var(--s-2); min-width: 0; }
    .ck { display: inline-grid; place-items: center; flex: none; width: var(--ctl-sm); height: var(--ctl-sm); cursor: pointer; }
    .ck input { width: 18px; height: 18px; min-height: 0; margin: 0; accent-color: var(--brand); }
    /* A row without a box to tick has its name in line with the others. */
    .folk:has(.ck) .one:not(:has(.ck)) { padding-left: calc(var(--ctl-sm) + var(--s-2)); }
    app-table-foot { padding: 0; }
    @media (min-width: 961px) { .folk td { padding-block: var(--s-2); } }
    @media (max-width: 960px) {
      .folk tbody tr.go { position: relative; padding-right: var(--s-8); }
      .folk td:first-child { padding-left: var(--s-1); }
      /* The facts stand beside their labels and under the name, not under the box to tick (26 Dec 2026). */
      .folk td:not(:first-child) { justify-content: flex-start; }
      .folk td::before { flex: none; margin-right: 0; }
      .folk:has(.ck) td:nth-child(2) { padding-left: calc(var(--s-1) + var(--ctl-sm) + var(--s-2)); }
      .folk td.tgo { display: block; position: absolute; top: 50%; right: var(--s-2); width: auto; padding: 0; transform: translateY(-50%); }
    }
    @media (max-width: 639px) { .folk:has(.ck) td:nth-child(3) { padding-left: calc(var(--s-1) + var(--ctl-sm) + var(--s-2)); } }
  `,
})
export class RolePeople {
  private readonly router = inject(Router);
  protected readonly behind = inject(RoleBehind);
  protected readonly giving = inject(RoleGiving);
  readonly role = input.required<RoleRecord>();
  readonly roles = input<readonly RoleRecord[]>([]);
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  readonly officeList = input<readonly { id: string; name: string }[]>([]);
  /** This person may give roles: Grant and Revoke on Permissions, and Admin users to choose people from. */
  readonly mayGive = input(false);
  /** This person may read the staff accounts, so the people can be named. */
  readonly mayName = input(false);
  /** Something on the role isn't saved yet: giving it now would give the role as it was. */
  readonly unsaved = input(false);
  /** The role as it was before its last changes, when this visit saw them: tells what is somebody's own. */
  readonly before = input<readonly RoleRecord[]>([]);
  /** What is being given now is this role, not the one that was open before. */
  readonly ours = input(true);
  readonly giveOpen = model(false);
  readonly chosen = model<readonly string[]>([]);
  readonly give = output<GiveTo[]>();

  protected readonly size = PAGE_SIZE;
  protected readonly page = linkedSignal({ source: () => this.role().key, computation: () => 0 });
  /** What was ticked or unticked by hand; everybody else is ticked when nothing of their own would go. */
  private readonly byHand = linkedSignal<string, ReadonlyMap<string, boolean>>({
    source: () => this.role().key,
    computation: () => new Map(),
  });

  protected readonly holders = computed(() => this.behind.holders(this.role(), this.officeList(), this.before()));
  protected readonly shown = computed(() => {
    const at = Math.min(this.page(), Math.max(0, Math.ceil(this.holders().length / PAGE_SIZE) - 1)) * PAGE_SIZE;
    return this.holders().slice(at, at + PAGE_SIZE);
  });
  /** Everyone the role can be given to again. */
  protected readonly again = computed(() => this.holders().filter((h) => h.can));
  protected readonly ticked = computed(() => this.again().filter((h) => this.on(h)));
  /** Said before, not only afterwards: who covers the whole LGU has no barangay with a role that goes by barangay (26 Dec 2026). */
  protected readonly bare = computed(() => {
    const none = this.ticked().filter((h) => h.noBarangay);
    return none.length
      ? `${someNames(none.map((h) => h.name))} would then have no barangay and see nothing. Choose their barangays first: press ${none.length === 1 ? 'their' : 'each'} name below.`
      : '';
  });

  protected readonly lead = computed(() => {
    const n = this.role().holders.length,
      late = this.holders().filter((h) => h.behind).length;
    if (!n)
      return 'Nobody holds this role yet.' + (this.mayGive() ? ' Give it to someone here, or choose it when an account is made.' : '');
    const hold = `${people(n)} ${n === 1 ? 'holds' : 'hold'} it`;
    if (!this.mayName()) return `${hold}. Their names need Admin users: ask the Super Admin.`;
    if (!this.behind.everyone()) return this.behind.reading() ? `${hold}. Reading who…` : hold + '.';
    if (!late && this.behind.comparing()) return `${hold}. Looking up what they have…`;
    if (!late) return hold + (this.behind.unread() ? '.' : n === 1 ? ', as it is now.' : ', and all of them have it as it is now.');
    return `${hold}. ${late === n ? (n === 1 ? 'They have' : 'All of them have') : late === 1 ? 'One of them has' : late + ' of them have'} something else than it gives now.`;
  });
  protected readonly againText = computed(() => {
    // Until then somebody may be ticked who has something of their own there.
    if (this.behind.comparing()) return 'Looking up what they have…';
    const t = this.ticked();
    if (!t.length) return 'Tick someone first';
    return t.length === 1 ? `Give it to ${t[0].name} again` : `Give it to those ${t.length} people now`;
  });

  protected on(h: Holder) {
    return this.byHand().get(h.id) ?? !h.own;
  }
  protected tick(h: Holder) {
    this.byHand.update((all) => new Map(all).set(h.id, !this.on(h)));
  }
  protected open(id: string) {
    void this.router.navigate(['/access/admin-users'], { queryParams: { person: id } });
  }
  protected close() {
    this.chosen.set([]);
    this.giveOpen.set(false);
    setTimeout(() => document.getElementById('give-new')?.focus());
  }
  protected start(list: GiveTo[]) {
    this.chosen.set([]);
    this.giveOpen.set(false);
    this.give.emit(list);
  }
  protected giveAgain() {
    this.give.emit(this.ticked().map((h) => ({ id: h.id, name: h.name, had: this.role().key, before: null })));
  }
}
