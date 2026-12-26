import { Component, computed, inject, input, model, output, signal } from '@angular/core';
import { AccessService, canOpenSub } from '../../core/access';
import type { PermissionUser } from '../../core/admin-permissions-api';
import { BARANGAYS } from '../../core/barangays';
import { RoleBehind } from '../../core/role-behind';
import type { GiveTo } from '../../core/role-give';
import { accessLost, barangayChange, lostWords, people, someNames } from '../../core/role-rules';
import type { RoleRecord } from '../../core/roles-api';
import { textHas } from '../../core/text-match';
import { TableSearch } from '../board/table-tools';
import { RoleGives } from './role-gives';

/** Staff shown without a search; whoever isn't among them is a name away. */
const AT_FIRST = 8;

/** One staff member in the list: whether they are chosen, why they can't be, and what the role changes for them. */
interface Choice {
  id: string;
  name: string;
  email: string;
  role: string;
  on: boolean;
  why: string;
  changes: string;
  places: readonly string[];
}

/**
 * Give a role to people right on its page (R15, 26 Dec 2026): choose one or more by name, see what each of them loses, choose
 * the barangays when it is a role for barangays, and give it in one press. After Create this is the next thing on the
 * page: until then every person took nine presses in Admin users, and their barangays were easily forgotten.
 */
@Component({
  selector: 'app-role-give-to',
  imports: [RoleGives, TableSearch],
  template: `
    <section aria-labelledby="gv-h">
      <h2 id="gv-h" tabindex="-1">Give this role to</h2>
      <app-role-gives [role]="role()" [names]="names()" [officeList]="officeList()" [roles]="roles()" />
      <p class="hint">Someone has one role at a time: this one takes the place of the role they have now, with its offices and emergency contacts.</p>
      @if (behind.everyone()) {
        <app-table-search label="Search staff" placeholder="Search a name, an email or a role" [value]="find()" (valueChange)="find.set($event)" />
        <ul class="who" aria-label="Staff">
          @for (c of shown(); track c.id) {
            <li [class.on]="c.on" [class.off]="!!c.why">
              <label class="pk">
                <input type="checkbox" [checked]="c.on" [disabled]="!!c.why" (change)="flip(c.id)" />
                <span><b>{{ c.name }}</b><small>{{ c.email || 'No email yet' }}</small></span>
              </label>
              <span class="has">{{ c.role || 'No role yet' }}</span>
              <span class="ch" [class.warn]="c.on && !!c.changes">{{ c.why || (c.on ? c.changes || 'They lose no pages or actions.' : '') }}</span>
              @if (c.on && barangayRole()) {
                <div class="br">
                  <span [class.warn]="!c.places.length">Barangays: <b>{{ c.places.length ? some(c.places) : 'none yet' }}</b></span>
                  @if (mayPlace()) {
                    <button type="button" class="btn small" [attr.aria-expanded]="placing() === c.id" (click)="placing.set(placing() === c.id ? '' : c.id)">{{ placing() === c.id ? 'Close the list' : c.places.length ? 'Change' : 'Choose' }}</button>
                    @if (c.places.length && othersDiffer(c)) { <button type="button" class="btn small" (click)="forAll(c.places)">Use these for everyone</button> }
                    @if (placing() === c.id) {
                      <div class="opts" role="group" [attr.aria-label]="'Barangays of ' + c.name">
                        @for (b of barangays; track b) { <label class="opt" [class.on]="c.places.includes(b)"><input type="checkbox" [checked]="c.places.includes(b)" (change)="place(c, b)" />{{ b }}</label> }
                      </div>
                    }
                  } @else if (!c.places.length) { <span class="warn">The Super Admin has to choose them.</span> }
                </div>
              }
            </li>
          } @empty { <li class="none">Nobody found for “{{ find().trim() }}”. Someone without an account gets one in Admin users first.</li> }
        </ul>
        @if (more()) { <p class="hint">And {{ more() }} more: type a name.</p> }
      } @else if (behind.problem()) {
        <p class="note bad" role="alert">{{ behind.problem() }} <button type="button" class="btn small" (click)="behind.readEveryone()">Try again</button></p>
      } @else { <p class="hint" role="status">Reading the staff accounts…</p> }
      <div class="acts">
        <button type="button" class="btn primary" [disabled]="!!off()" (click)="send()">{{ sendText() }}</button>
        <button type="button" class="btn" (click)="cancel.emit()">Cancel</button>
        @if (off()) { <span class="hint">{{ off() }}</span> }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    section { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
    h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; }
    h2:focus { outline: none; }
    .hint { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    app-table-search { flex: none; }
    .who { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
    li { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 4fr) minmax(0, 6fr); align-items: center; gap: var(--s-1) var(--s-4); padding: var(--s-1) var(--s-3); font-size: var(--fs-sm); color: var(--slate); }
    li + li { border-top: 1px solid var(--line); }
    li.on { background: var(--brand-wash); }
    li.off .pk { cursor: default; }
    li.none { display: block; padding: var(--s-3); }
    .pk { display: flex; align-items: center; gap: var(--s-3); min-height: var(--ctl); cursor: pointer; }
    .pk > span { min-width: 0; overflow-wrap: anywhere; }
    .pk b { display: block; font-size: var(--fs-md); font-weight: 500; color: var(--ink); }
    li.off b { color: var(--muted); }
    .pk small { color: var(--muted); font-size: var(--fs-xs); }
    input[type='checkbox'] { flex: none; width: 18px; height: 18px; min-height: 0; margin: 0; accent-color: var(--brand); }
    .has, .ch { overflow-wrap: anywhere; }
    .warn { color: var(--gold-800); }
    .br { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); padding: 0 0 var(--s-2) var(--s-7); }
    .br b { font-weight: 500; }
    .opts { flex: 1 1 100%; display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: var(--s-1); }
    .opt { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--white); cursor: pointer; }
    .opt.on { border-color: var(--brand-200); }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
    @media (max-width: 800px) {
      li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-block: var(--s-2); }
      .has, .ch { padding-left: var(--s-7); }
      .ch:empty { display: none; }
      .opts { grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); }
    }
  `,
})
export class RoleGiveTo {
  private readonly access = inject(AccessService);
  protected readonly behind = inject(RoleBehind);
  readonly role = input.required<RoleRecord>();
  readonly roles = input<readonly RoleRecord[]>([]);
  /** Office and barangay names by id, for what the role gives. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  readonly officeList = input<readonly { id: string; name: string }[]>([]);
  /** Something on the role isn't saved yet: people would get it as it was. */
  readonly unsaved = input(false);
  /** Who is chosen, by person id. The page keeps it, so it can ask before it is lost. */
  readonly chosen = model<readonly string[]>([]);
  readonly cancel = output<void>();
  readonly give = output<GiveTo[]>();

  protected readonly find = signal('');
  /** The barangays chosen here, by person; whoever isn't in it keeps the ones they have. */
  private readonly places = signal<ReadonlyMap<string, readonly string[]>>(new Map());
  /** Whose list of barangays is open. */
  protected readonly placing = signal('');
  protected readonly barangays = BARANGAYS.map((b) => b.name);
  protected readonly barangayRole = computed(() => this.role().scope === 'barangay');
  /** The server takes barangays with a role only from someone who can open Permissions. */
  protected readonly mayPlace = computed(() => canOpenSub(this.access.current(), 'access', 'permissions'));
  private readonly staff = computed(() => [...(this.behind.everyone() ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
  private readonly picked = computed(() => this.staff().filter((u) => this.chosen().includes(u.person_id)));

  private choice(u: PermissionUser): Choice {
    const on = this.chosen().includes(u.person_id);
    return {
      id: u.person_id,
      name: u.name,
      email: u.email ?? '',
      role: u.role,
      on,
      why: this.cannot(u),
      changes: on ? this.changes(u) : '',
      places: this.placesOf(u),
    };
  }
  /** What they lose with it: whole sections, and pages or actions in a section this role opens as well (R15). */
  private changes(u: PermissionUser): string {
    const goes = lostWords(accessLost(u.person?.tabs, [this.role().grant])),
      whole = barangayChange(u.scope, this.role().scope) === 'whole';
    return [goes ? `They lose ${goes}.` : '', whole ? 'They get the whole LGU.' : ''].filter(Boolean).join(' ');
  }
  private cannot(u: PermissionUser): string {
    if (u.role_key === this.role().key) return 'Has it already.';
    if (u.super_admin) return 'The Super Admin can do everything already.';
    if (u.person_id === this.access.signedIn()?.id) return 'This is you: somebody else has to give you another role.';
    return u.disabled_at ? 'Their account is turned off.' : '';
  }
  private placesOf(u: PermissionUser): readonly string[] {
    return this.places().get(u.person_id) ?? (Array.isArray(u.scope) ? u.scope : []);
  }
  private readonly matches = computed(() => {
    const q = this.find().trim();
    return this.staff().filter(
      (u) => !this.chosen().includes(u.person_id) && (q ? textHas([u.name, u.email, u.role].join(' '), q) : !this.cannot(u)),
    );
  });
  /** The chosen ones stay on top, whatever is searched next. */
  protected readonly shown = computed(() => [...this.picked(), ...this.matches().slice(0, AT_FIRST)].map((u) => this.choice(u)));
  protected readonly more = computed(() => Math.max(0, this.matches().length - AT_FIRST));

  protected some(places: readonly string[]) {
    return someNames(places, 3);
  }
  protected flip(id: string) {
    const on = !this.chosen().includes(id);
    this.chosen.update((list) => (on ? [...list, id] : list.filter((x) => x !== id)));
    // Without a barangay they would see nothing: their list opens by itself.
    const u = this.staff().find((x) => x.person_id === id);
    if (on && u && this.barangayRole() && this.mayPlace() && !this.placesOf(u).length) this.placing.set(id);
    else if (!on && this.placing() === id) this.placing.set('');
  }
  protected place(c: Choice, barangay: string) {
    this.places.update((all) =>
      new Map(all).set(c.id, c.places.includes(barangay) ? c.places.filter((b) => b !== barangay) : [...c.places, barangay].sort()),
    );
  }
  protected othersDiffer(c: Choice) {
    const mine = [...c.places].sort().join();
    return this.picked().some((u) => u.person_id !== c.id && [...this.placesOf(u)].sort().join() !== mine);
  }
  protected forAll(places: readonly string[]) {
    this.places.update((all) => {
      const next = new Map(all);
      for (const u of this.picked()) next.set(u.person_id, places);
      return next;
    });
    this.placing.set('');
  }

  /** Why it can't be given yet, beside the button. */
  protected readonly off = computed(() => {
    if (this.unsaved()) return 'People get the role as it is saved. Save or discard the changes first.';
    if (!this.picked().length) return 'Choose someone first.';
    if (!this.barangayRole() || !this.mayPlace()) return '';
    const without = this.picked().filter((u) => !this.placesOf(u).length);
    return without.length
      ? `Still needed: the barangays of ${someNames(
          without.map((u) => u.name),
          2,
        )}.`
      : '';
  });
  protected readonly sendText = computed(() => {
    const p = this.picked();
    return !p.length ? 'Give it' : 'Give it to ' + (p.length === 1 ? p[0].name : people(p.length));
  });
  protected send() {
    if (this.off()) return;
    this.give.emit(
      this.picked().map((u) => ({
        id: u.person_id,
        name: u.name,
        had: u.role_key ?? '',
        before: this.roles().find((r) => r.key === u.role_key) ?? null,
        ...(this.barangayRole() && this.mayPlace() ? { barangays: this.placesOf(u) } : {}),
      })),
    );
  }
}
