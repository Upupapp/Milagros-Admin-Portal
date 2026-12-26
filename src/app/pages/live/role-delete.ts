import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { AccessService } from '../../core/access';
import type { PermissionUser } from '../../core/admin-permissions-api';
import { ApiError, describeError, isStaleWrite } from '../../core/api-client';
import { noAnswer } from '../../core/lost-answer';
import { RoleBehind } from '../../core/role-behind';
import { type GiveRow, RoleGiving } from '../../core/role-give';
import {
  CASHIER_ROLES,
  accessLost,
  barangayChange,
  cashierNames,
  listWords,
  lostWords,
  opensSections,
  people,
  someNames,
} from '../../core/role-rules';
import { type RoleRecord, RolesApi } from '../../core/roles-api';
import { GiveProgress } from './give-progress';
import { ConfirmDialog } from './live-bits';
import { RoleGives } from './role-gives';

/** What became of a role that was deleted: for the list, which says it. */
export interface RoleGone {
  role: RoleRecord;
  /** The role its people have now, and the people, with what is left to do for them. */
  to: RoleRecord | null;
  moved: readonly GiveRow[];
}

/**
 * Deleting a role (R4, 26 Dec 2026). Its people get another role first, one after the other: the box says before what that
 * changes for them, names each one while it goes on, stays open when somebody can't be moved, and then goes on with the rest
 * only. Before, it closed with one general sentence, and a second try moved everybody again.
 */
@Component({
  selector: 'app-role-delete',
  imports: [ConfirmDialog, GiveProgress, RoleGives],
  providers: [RoleGiving],
  template: `
    <app-confirm-dialog [title]="'Delete the role ' + role().title + '?'" [confirmLabel]="label()" [danger]="true" [busy]="busy()" [disabled]="!!off()" (confirm)="go()" (cancel)="close()">
      @if (giving.rows().length) {
        <app-give-progress [role]="to()?.title ?? ''" doing="Moving" [bare]="true" />
        @if (!busy() && giving.left().length) { <p>The role is not deleted yet: {{ listed(leftNames()) }} {{ leftNames().length === 1 ? 'still holds' : 'still hold' }} it.</p> }
      } @else if (holders().length) {
        <p>{{ holdText() }} Choose the role they get instead.</p>
        <label class="field">Give them<select (change)="moveTo.set($any($event.target).value)"><option value="" [selected]="!moveTo()">Choose a role</option>@for (o of others(); track o.key) { <option [value]="o.key" [selected]="o.key === moveTo()">{{ o.title }}</option> }</select></label>
        @if (to(); as t) {
          <app-role-gives [role]="t" [names]="names()" [officeList]="officeList()" [roles]="roles()" />
          @for (w of warnings(); track w) { <p class="warn">{{ w }}</p> }
        }
      } @else { <p>Nobody holds it.</p> }
      @if (cashier()) { <p class="warn">{{ cashier() }}</p> }
      @if (off() && holders().length && !giving.rows().length && moveToSelf()) { <p class="warn">{{ off() }}</p> }
      @if (problem()) { <p class="bad" role="alert">{{ problem() }}</p> }
      <p class="hint">{{ role().built_in === false ? "It was made here, so it can't be put back afterwards." : 'It came with the portal, so it can be put back later: it then stands under Deleted, above the list.' }} The Audit log keeps a record.</p>
    </app-confirm-dialog>
  `,
  styles: `
    p { margin: 0; overflow-wrap: anywhere; }
    .field { display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-sm); color: var(--slate); }
    .field select { min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--muted); border-radius: var(--r-md); background: var(--white); color: var(--ink); font: inherit; font-size: var(--fs-md); }
    .warn { color: var(--gold-800); font-size: var(--fs-sm); }
    .bad { color: var(--rose); font-size: var(--fs-sm); }
    .hint { color: var(--muted); font-size: var(--fs-sm); }
  `,
})
export class RoleDelete {
  private readonly rolesApi = inject(RolesApi);
  private readonly access = inject(AccessService);
  private readonly behind = inject(RoleBehind);
  protected readonly giving = inject(RoleGiving);
  readonly role = input.required<RoleRecord>();
  readonly roles = input<readonly RoleRecord[]>([]);
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  readonly officeList = input<readonly { id: string; name: string }[]>([]);
  /** Put away without deleting; true when somebody was moved already, or it was tried: the roles are then read again. */
  readonly closed = output<boolean>();
  readonly deleted = output<RoleGone>();

  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly moveTo = signal('');
  /** The role as it was read again here: who holds it can have changed since the page was opened. */
  private readonly fresh = signal<RoleRecord | null>(null);
  /** Everybody who got the other role, also in an earlier round. */
  private readonly moved: GiveRow[] = [];
  private gone = false;
  protected readonly listed = listWords;

  protected readonly now = computed(() => this.fresh() ?? this.role());
  protected readonly holders = computed(() => this.now().holders);
  /** Any other role that opens something: with one that opens nothing they would see nothing. */
  protected readonly others = computed(() => this.roles().filter((r) => r.key !== this.role().key && opensSections(r.grant).length > 0));
  protected readonly to = computed(() => this.others().find((r) => r.key === this.moveTo()) ?? null);
  private readonly staff = computed(() =>
    this.holders()
      .map((id) => this.behind.byId().get(id))
      .filter((u): u is PermissionUser => !!u),
  );
  /** "2 people hold it: Ana Cruz and Ben Reyes." */
  protected readonly holdText = computed(() => {
    const n = this.holders().length,
      names = someNames(this.staff().map((u) => u.name));
    return `${people(n)} ${n === 1 ? 'holds' : 'hold'} it${names && this.staff().length === n ? ': ' + names : ''}.`;
  });
  protected readonly leftNames = computed(() => this.giving.left().map((r) => r.name));
  protected readonly moveToSelf = computed(() => this.holders().includes(this.access.signedIn()?.id ?? ''));

  /** What the other role changes for them beyond what it gives, said before they are moved. */
  protected readonly warnings = computed(() => {
    const t = this.to();
    if (!t) return [];
    const out: string[] = [],
      names = (change: string) =>
        this.staff()
          .filter((u) => barangayChange(u.scope, t.scope) === change)
          .map((u) => u.name),
      whole = names('whole'),
      none = names('none');
    if (whole.length)
      out.push(`${someNames(whole)} ${whole.length === 1 ? 'gets' : 'get'} the whole LGU with it, not only their own barangays.`);
    if (none.length)
      out.push(
        `${someNames(none)} ${none.length === 1 ? 'covers' : 'cover'} the whole LGU now and will have no barangay: until one is chosen on their page they see nothing.`,
      );
    for (const u of this.staff()) {
      const own = lostWords(accessLost(u.person?.tabs, [this.role().grant, t.grant]));
      if (own) out.push(`${u.name} also has ${own}, beside the role. That goes.`);
    }
    return out;
  });
  protected readonly cashier = computed(() => {
    if (!CASHIER_ROLES.includes(this.role().key)) return '';
    const rest = cashierNames(this.roles(), this.role().key);
    return `People with this role can take payments and give refunds. After this only ${rest ? `the ${rest}` : 'the Super Admin'} can.`;
  });

  /** Why it can't be deleted yet. */
  protected readonly off = computed(() => {
    if (!this.holders().length || (this.giving.rows().length && !this.giving.left().length)) return '';
    if (this.moveToSelf())
      return 'You hold this role yourself, and nobody can change their own role. Ask somebody else to give you another one first.';
    return this.to() ? '' : 'Choose the role they get instead.';
  });
  protected readonly label = computed(() => {
    const left = this.giving.left();
    if (!this.holders().length || (this.giving.rows().length && !left.length)) return 'Delete role';
    if (!this.giving.rows().length) return 'Move them and delete';
    return left.some((r) => r.state === 'waiting') ? `Go on with the other ${left.length === 1 ? 'one' : left.length}` : 'Try again';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
  }

  protected close() {
    this.closed.emit(this.giving.rows().length > 0 || this.moved.length > 0);
  }
  protected async go() {
    if (this.busy() || this.off()) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      if (this.holders().length) {
        if (!(await this.move())) return;
      }
      await this.remove();
    } catch (e) {
      if (!this.gone)
        this.problem.set((this.giving.done() ? 'They have the other role now, but this one is not deleted yet. ' : '') + describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  /** Its people get the other role. True when nobody is left. */
  private async move(): Promise<boolean> {
    const to = this.to()!;
    if (this.giving.rows().length) await this.giving.goOn();
    else
      await this.giving.start(
        to,
        this.holders().map((id) => ({
          id,
          name: this.behind.names().get(id) ?? 'A staff member',
          had: this.role().key,
          before: this.role(),
        })),
      );
    return !this.gone && !this.giving.left().length;
  }
  /**
   * Nobody holds it any more, as far as this page knows. Whatever goes wrong is looked up before it is told: a lost answer may
   * have deleted it, and somebody may have been given the role a moment ago.
   */
  private async remove() {
    let why: unknown;
    for (let i = 0; i < 3 && !this.gone; i++) {
      const known = !i && !this.giving.rows().length,
        now = known ? this.now() : (await this.rolesApi.list()).items.find((r) => r.key === this.role().key);
      if (this.gone) return;
      if (!now) return this.finish();
      if (now.holders.length) {
        this.keepMoved();
        this.fresh.set(now);
        void this.behind.readEveryone();
        this.problem.set(`${people(now.holders.length)} got this role in the meantime. Choose what they get instead.`);
        return;
      }
      try {
        await this.rolesApi.remove(now.key, now.version);
        return this.finish();
      } catch (e) {
        why = e;
        const code = e instanceof ApiError ? e.code : '';
        if (!noAnswer(e) && !isStaleWrite(e) && code !== 'ROLE_IN_USE' && code !== 'NOT_FOUND') throw e;
      }
    }
    if (!this.gone) throw why;
  }
  private keepMoved() {
    this.moved.push(...this.giving.rows().filter((r) => r.state === 'done'));
    this.giving.clear();
  }
  private finish() {
    if (this.gone) return;
    const to = this.to();
    this.keepMoved();
    this.deleted.emit({ role: this.role(), to, moved: this.moved });
  }
}
