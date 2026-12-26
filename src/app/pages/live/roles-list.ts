import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { dateShort } from '../../core/dates';
import { opensLike, opensText, people, plainNote, someNames } from '../../core/role-rules';
import type { RoleRecord } from '../../core/roles-api';
import { searchWords, textHas } from '../../core/text-match';
import { Icon } from '../../core/ui';
import { BOARD_STYLES } from '../board/board-kit';
import { TABLE_STYLES, TableFoot, TableSearch } from '../board/table-tools';
import { ListState } from './live-bits';

/** A role the town made itself. */
export const madeHere = (r: RoleRecord) => r.built_in === false;
/** A built-in role that isn't as it came any more (R18). The server writes that date on the town's own roles too, where it says nothing. */
export const changedHere = (r: RoleRecord) => !madeHere(r) && !!r.customized_at;

const byTitle = (a: RoleRecord, b: RoleRecord) => a.title.localeCompare(b.title);
const VIEWS: Record<string, (r: RoleRecord) => boolean> = {
  used: (r) => r.holders.length > 0,
  nobody: (r) => !r.holders.length,
  changed: changedHere,
  made: madeHere,
};
/** An office by its first letters, as staff call it: "mdrrmo" for the Municipal Disaster Risk Reduction Management Office. */
const initials = (office: string) =>
  searchWords(office)
    .split(' ')
    .filter((w) => !['of', 'and', 'the', 'for'].includes(w))
    .map((w) => w[0] ?? '')
    .join('');

/** One row: the role, and what of it was found when the words are not in its name (R27: "release relief"). */
export interface RolesRow {
  role: RoleRecord;
  found: string;
}

/**
 * What is shown of the roles: the quick choice, the search, the filters, the order and the page. The page keeps it, so the
 * list is as it was left when someone comes back from a role.
 */
export class RolesListState {
  constructor(
    readonly roles: () => readonly RoleRecord[],
    readonly deleted: () => readonly RoleRecord[],
  ) {}
  /** The quick choice: all, used, nobody, changed, made or deleted. */
  readonly show = signal('all');
  readonly query = signal('');
  readonly office = signal('');
  readonly where = signal('');
  readonly order = signal('people');

  /** The quick choices with how many roles each shows; one that would show none, or simply all of them, is left out. */
  readonly choices = computed(() => {
    const all = this.roles(),
      line = (key: string, label: string) => ({ key, label, n: all.filter(VIEWS[key]).length });
    return [
      { key: 'all', label: 'All', n: all.length },
      ...[line('used', 'In use'), line('nobody', 'Held by nobody'), line('changed', 'Changed here'), line('made', 'Made here')].filter(
        (c) => c.n > 0 && c.n < all.length,
      ),
      ...(this.deleted().length ? [{ key: 'deleted', label: 'Deleted', n: this.deleted().length }] : []),
    ];
  });
  /** The choice that counts: when it has gone (the last deleted role was put back) it is All again. */
  readonly view = computed(() => (this.choices().some((c) => c.key === this.show()) ? this.show() : 'all'));
  readonly offices = computed(() => [...new Set(this.roles().map((r) => r.office))].filter(Boolean).sort((a, b) => a.localeCompare(b)));

  readonly rows = computed<RolesRow[]>(() => {
    const q = this.query().trim(),
      long = q.length > 2,
      short = searchWords(q).replace(/ /g, ''),
      view = this.view(),
      from = (view === 'deleted' ? this.deleted() : this.roles().filter(VIEWS[view] ?? (() => true))).filter(
        (r) => (!this.office() || r.office === this.office()) && (!this.where() || r.scope === this.where()),
      ),
      sorted = [...from].sort(
        (a, b) => (this.order() === 'people' && view !== 'deleted' ? b.holders.length - a.holders.length : 0) || byTitle(a, b),
      ),
      named = (r: RoleRecord) =>
        textHas(r.title, q) ||
        textHas(r.office, q) ||
        textHas(plainNote(r.note), q) ||
        (long && !!short && initials(r.office ?? '').startsWith(short));
    // First the roles that are called so, then the ones that only open it.
    return [
      ...sorted.filter(named).map((role) => ({ role, found: '' })),
      ...(long
        ? sorted
            .filter((r) => !named(r))
            .map((role) => ({ role, found: opensLike(role.grant, q) }))
            .filter((x) => x.found)
        : []),
    ];
  });
  /** Another choice, word or order starts at the first page. */
  readonly page = linkedSignal({
    source: () => [this.view(), this.query(), this.office(), this.where(), this.order()].join('\n'),
    computation: () => 0,
  });

  /** Pressed again it is off: back to All. */
  choose(key: string) {
    this.show.set(this.view() === key ? 'all' : key);
  }
  clear() {
    this.show.set('all');
    this.query.set('');
    this.office.set('');
    this.where.set('');
  }
}

const PAGE_SIZE = 10;

/**
 * Access control › Roles, the list (owner's polish of Administration, 26 Dec 2026): one table over the full width, the roles in
 * use first, with who holds each and what it opens in a few words. A row opens the role, which then takes the whole page
 * (`roles-live.ts`); a deleted one can be put back here.
 */
@Component({
  selector: 'app-roles-list',
  imports: [Icon, ListState, RouterLink, TableFoot, TableSearch],
  template: `
    <section class="bcard tcard" aria-label="Roles" [attr.aria-busy]="busy()">
      <div class="ttools">
        <app-table-search label="Search roles" placeholder="Search a role, an office or a page" [value]="state().query()" (valueChange)="state().query.set($event)" />
        <label class="vfield"><span>Office</span>
          <select aria-label="Office" (change)="state().office.set($any($event.target).value)">
            <option value="" [selected]="!state().office()">All</option>
            @for (o of state().offices(); track o) { <option [value]="o" [selected]="o === state().office()">{{ o }}</option> }
          </select>
        </label>
        <label class="vfield"><span>Barangays</span>
          <select aria-label="Barangays" (change)="state().where.set($any($event.target).value)">
            <option value="" [selected]="!state().where()">All</option>
            <option value="lgu" [selected]="state().where() === 'lgu'">Whole LGU</option>
            <option value="barangay" [selected]="state().where() === 'barangay'">Own barangays</option>
          </select>
        </label>
        @if (!removed()) {
          <label class="vfield"><span>Order</span>
            <select aria-label="Order" (change)="state().order.set($any($event.target).value)">
              <option value="people" [selected]="state().order() === 'people'">Most people first</option>
              <option value="name" [selected]="state().order() === 'name'">A to Z</option>
            </select>
          </label>
        }
      </div>
      <app-list-state [loading]="busy()" [error]="error()" [count]="state().roles().length" what="the roles" empty="There are no roles yet." icon="shield" (retry)="retry.emit()" />
      @if (state().roles().length || removed()) {
        <p class="sr-only" role="status">{{ total() === 1 ? '1 role' : total() + ' roles' }}</p>
        @if (total()) {
          <div class="scroll-x">
            <table class="blist tlist as-cards wide roles"><caption class="sr-only">{{ removed() ? 'Deleted roles' : 'Roles' }}</caption>
              <thead><tr>
                <th>Role</th><th>Barangays</th><th>{{ removed() ? 'What it opened' : 'What it opens' }}</th><th>{{ removed() ? 'Deleted' : 'People' }}</th>
                <th class="tgo"><span class="sr-only">{{ removed() ? 'Put back' : 'Open' }}</span></th>
              </tr></thead>
              <tbody>
                @for (x of shown(); track x.role.key) {
                  @if (removed()) {
                    <tr class="gone">
                      <td data-label="Role"><span class="t">{{ x.role.title }}</span><span class="s">{{ x.role.office || 'No office' }}</span></td>
                      <td data-label="Barangays" [class.whole]="x.role.scope !== 'barangay'">{{ where(x.role) }}</td>
                      <td data-label="What it opened">{{ x.found || opens(x.role) || 'Nothing' }}</td>
                      <td data-label="Deleted">{{ day(x.role) }}</td>
                      <td class="act">@if (mayPutBack()) { <button type="button" class="btn small" [disabled]="working()" [attr.aria-label]="'Put back ' + x.role.title" (click)="putBack.emit(x.role)">Put back</button> }</td>
                    </tr>
                  } @else {
                    <tr class="go" (click)="go(x.role.key)">
                      <td data-label="Role">
                        <a class="rowpick" [id]="'role-' + x.role.key" routerLink="/access/roles" [queryParams]="{ id: x.role.key }" (click)="$event.stopPropagation()"><span class="t">{{ x.role.title }}</span></a>
                        <span class="s">{{ x.role.office || 'No office' }}@if (mark(x.role); as m) {<b> · {{ m }}</b>}</span>
                      </td>
                      <td data-label="Barangays" [class.whole]="x.role.scope !== 'barangay'">{{ where(x.role) }}</td>
                      <td data-label="What it opens" [class.warn]="!opens(x.role)">{{ x.found || opens(x.role) || 'Opens nothing yet' }}</td>
                      <td data-label="People" [class.nil]="!x.role.holders.length">{{ who(x.role) }}</td>
                      <td class="tgo"><span aria-hidden="true"><app-icon name="chevron" [size]="14" /></span></td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
          <app-table-foot [total]="total()" [size]="size" label="Pages of roles" [page]="state().page()" (pageChange)="state().page.set($event)" />
        } @else {
          <div class="nomatch">
            <p><b>No roles match.</b>@if (asksSuperAdmin()) { The Super Admin isn't a role: they can always open and do everything. } @else { Try another word, or another choice above. }</p>
            <button type="button" class="btn" (click)="state().clear()">Show all roles</button>
          </div>
        }
        @if (removedProblem()) { <p class="unread">The deleted roles couldn't be read, so none can be put back now. <button type="button" class="btn small" [disabled]="busy()" (click)="retry.emit()">Try again</button></p> }
      }
    </section>
  `,
  styles:
    BOARD_STYLES +
    TABLE_STYLES +
    `
    :host { min-width: 0; }
    .ttools { padding-inline: var(--s-4); }
    .vfield { max-width: 100%; }
    .vfield select { min-width: 0; max-width: 13rem; text-overflow: ellipsis; }
    /* Names and words are read from the left; the rows stand close, so ten of them fit the window. */
    .roles th, .roles td { text-align: left; }
    .roles th:nth-child(1) { width: 34%; } .roles th:nth-child(2) { width: 14%; } .roles th:nth-child(3) { width: 32%; } .roles th:nth-child(4) { width: 20%; }
    .roles :is(th, td):first-child { padding-left: var(--s-4); }
    .roles td { overflow-wrap: anywhere; }
    .roles .s b { font-weight: 500; color: var(--brand-700); }
    .roles .warn { color: var(--gold-800); }
    .roles .nil { color: var(--muted); }
    .roles tr.gone { cursor: default; }
    .roles .act { width: 1%; white-space: nowrap; }
    /* A row that opens shows it at any time, not only under a pointer. */
    .roles .tgo span { visibility: visible; color: var(--muted); }
    .nomatch, .unread { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); margin: 0; padding: var(--s-4); font-size: var(--fs-sm); color: var(--slate); }
    .nomatch p { margin: 0; flex: 1 1 18rem; }
    .nomatch b { font-weight: 500; color: var(--ink); }
    .unread { justify-content: flex-start; border-top: 1px solid var(--line); }
    @media (min-width: 961px) { .roles td { padding-block: var(--s-2); } }
    /* Below that each role is a card: its name and office, then what matters of the rest, and the arrow at the right. */
    @media (max-width: 960px) {
      .roles tbody tr.go { position: relative; padding-right: var(--s-8); }
      .roles td:first-child { padding-left: var(--s-2); }
      .roles td::before { flex: none; }
      .roles td.whole { display: none; }
      .roles td.tgo { display: block; position: absolute; top: 50%; right: var(--s-2); width: auto; padding: 0; transform: translateY(-50%); }
    }
    @media (max-width: 639px) {
      .ttools > .vfield { flex: 1 1 100%; } .vfield select { flex: 1; max-width: none; }
      .roles td.nil { display: none; }
    }
  `,
})
export class RolesList {
  private readonly router = inject(Router);
  readonly state = input.required<RolesListState>();
  /** The names of staff by their id, when this person may read them. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  readonly busy = input(false);
  readonly error = input('');
  /** The deleted roles couldn't be read: said, instead of a choice that is simply missing (R13). */
  readonly removedProblem = input(false);
  readonly mayPutBack = input(false);
  readonly working = input(false);
  readonly retry = output<void>();
  readonly putBack = output<RoleRecord>();

  protected readonly size = PAGE_SIZE;
  protected readonly removed = computed(() => this.state().view() === 'deleted');
  protected readonly total = computed(() => this.state().rows().length);
  protected readonly shown = computed(() => {
    const last = Math.max(0, Math.ceil(this.total() / PAGE_SIZE) - 1),
      at = Math.min(this.state().page(), last) * PAGE_SIZE;
    return this.state()
      .rows()
      .slice(at, at + PAGE_SIZE);
  });
  protected readonly asksSuperAdmin = computed(() => /^super/i.test(this.state().query().trim()));

  protected go(key: string) {
    void this.router.navigate(['/access/roles'], { queryParams: { id: key } });
  }
  protected opens(r: RoleRecord) {
    return opensText(r.grant);
  }
  protected where(r: RoleRecord) {
    return r.scope === 'barangay' ? 'Own barangays' : 'Whole LGU';
  }
  protected mark(r: RoleRecord) {
    return madeHere(r) ? 'Made here' : changedHere(r) ? 'Changed here' : '';
  }
  protected day(r: RoleRecord) {
    return r.deleted_at ? dateShort(r.deleted_at) : '';
  }
  /** Up to two names, or how many when somebody's name isn't known here. */
  protected who(r: RoleRecord) {
    if (!r.holders.length) return 'Nobody';
    const names = r.holders.map((id) => this.names().get(id) ?? '');
    return names.every(Boolean)
      ? someNames(
          names.sort((a, b) => a.localeCompare(b)),
          2,
        )
      : people(r.holders.length);
  }
}
