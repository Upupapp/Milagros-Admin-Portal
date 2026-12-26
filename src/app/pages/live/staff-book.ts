import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AccessService, can, canOpenSub } from '../../core/access';
import { ApiClient, ApiError, describeError } from '../../core/api-client';
import { DOMAINS, OfficeAccessApi, readsOfficeLists } from '../../core/office-access-api';
import type { SetupBefore } from '../../core/office-fill';
import { drop } from '../../core/persist';
import type { RoleEntry, RoleWas, SectionOffices, StaffAccount, StaffRole } from '../../core/staff-accounts';

type StaffPage = { items: StaffAccount[]; next_cursor?: string | null };
/** The most the server gives in one page (Milagros-Backend access/admin-routes.ts UsersQuery). */
const PAGE = 500;
const MOST_PAGES = 20;

/**
 * What Admin users knows about the staff accounts: one place for the list and for the open person, so both always show the
 * same (26 Dec 2026). The page provides it.
 *
 * Every read and every answer gets a number, and the newer one counts: a person read or saved after the list was asked for
 * is shown as that answer has them, and the next full read of the list takes over again. A read that fails takes nothing
 * away: the rows stay, `at` says from when they are and `error` says why there is nothing newer.
 */
@Injectable()
export class StaffBook {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  private readonly officeApi = inject(OfficeAccessApi);

  private turn = 0;
  private reading = 0;
  private readingRoles = 0;
  private readingOffices = 0;
  private left = false;
  private readonly list = signal<{ rows: ReadonlyMap<string, StaffAccount>; turn: number } | null>(null);
  /** Accounts read or saved on their own since, by their id; null for one that is gone. */
  private readonly later = signal<ReadonlyMap<string, { row: StaffAccount | null; turn: number }>>(new Map());
  private readonly known = computed(() => {
    const list = this.list(),
      out = new Map(list?.rows ?? []);
    for (const [id, one] of this.later()) {
      if (list && one.turn < list.turn) continue;
      if (one.row) out.set(id, one.row);
      else out.delete(id);
    }
    return out;
  });

  /** Every staff account, the first one made first; null until the list was read once. */
  readonly people = computed<readonly StaffAccount[] | null>(() => (this.list() ? [...this.known().values()] : null));
  /** When the whole list was last read. */
  readonly at = signal<number | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');

  /** The roles there are today; null when they were never read, or when this person can't open Roles. */
  readonly roles = signal<readonly StaffRole[] | null>(null);
  readonly rolesError = signal('');
  /** Who has which offices, for each Sakuna section this person may see; null when that was never read. */
  readonly offices = signal<readonly SectionOffices[] | null>(null);
  readonly officesError = signal('');

  readonly me = computed(() => this.access.current());
  /** The Super Admin, signed in as themselves and not looking at the portal as someone else. */
  readonly superAdmin = computed(() => !!this.access.signedIn()?.superAdmin && !this.access.viewingAs());
  readonly mayReadRoles = computed(() => canOpenSub(this.me(), 'access', 'roles'));
  readonly mayReadOffices = computed(() => readsOfficeLists(this.me()));
  readonly mayReadLog = computed(() => canOpenSub(this.me(), 'access', 'audit-log'));
  /** Grant or Revoke, where the server looks for them for every change to a person: on Permissions, not on Admin users. */
  may(action: 'Grant' | 'Revoke'): boolean {
    const me = this.me();
    return !this.access.viewingAs() && (me.superAdmin || can(me, 'access', 'Permissions', action));
  }
  /** The sections whose offices this person may see: Evacuees and Relief & logistics are the Super Admin's alone. */
  readonly sections = computed(() => DOMAINS.filter((d) => !d.superAdminOnly || this.superAdmin()));

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.left = true));
  }

  /** An account by its id or by the person's id, as it is known now. */
  find(id: string): StaffAccount | null {
    const all = this.known();
    return all.get(id) ?? [...all.values()].find((u) => u.person_id === id) ?? null;
  }
  roleOf(u: StaffAccount): StaffRole | null {
    return (u.role_key && this.roles()?.find((r) => r.key === u.role_key)) || null;
  }

  /** Reads everything again, side by side. What is on screen stays until the answers are there. */
  refresh(): void {
    void this.load();
    void this.readRoles();
    void this.readOffices();
  }

  /** Every account, however many pages that takes. A part of the list is never shown as if it were all of it. */
  async load(): Promise<void> {
    const turn = (this.reading = ++this.turn);
    this.busy.set(true);
    try {
      const rows = new Map<string, StaffAccount>();
      let cursor: string | undefined;
      for (let page = 0; ; page++) {
        if (page === MOST_PAGES) throw new ApiError(409, 'STAFF_LIST_LIMIT', 'There are too many staff accounts to list here.');
        const r: StaffPage = await this.api.get<StaffPage>('/staff/users', { query: { include: 'access', limit: PAGE, cursor } });
        for (const u of r.items) rows.set(u.id, u);
        if (!r.next_cursor) break;
        cursor = r.next_cursor;
      }
      if (this.reading !== turn || this.left) return;
      this.list.set({ rows, turn });
      this.later.update((all) => new Map([...all].filter(([, one]) => one.turn > turn)));
      this.at.set(Date.now());
      this.error.set('');
    } catch (e) {
      if (this.reading === turn && !this.left) this.error.set(describeError(e));
    } finally {
      if (this.reading === turn) this.busy.set(false);
    }
  }

  /** One account, read on its own: null when it isn't there any more. Throws when it can't be read now. */
  async read(id: string): Promise<StaffAccount | null> {
    const known = this.find(id),
      turn = ++this.turn;
    try {
      const row = await this.api.get<StaffAccount>('/staff/users/' + encodeURIComponent(known?.id ?? id));
      this.keep(row.id, row, turn);
      return row;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      if (known) this.keep(known.id, null, turn);
      return null;
    }
  }
  /** What the server answered to a save. */
  put(row: StaffAccount): void {
    this.keep(row.id, row, ++this.turn);
  }
  /** The account was deleted. */
  remove(id: string): void {
    this.keep(id, null, ++this.turn);
  }
  private keep(id: string, row: StaffAccount | null, turn: number): void {
    this.later.update((all) => ((all.get(id)?.turn ?? 0) > turn ? all : new Map(all).set(id, { row, turn })));
  }

  /** The roles of today. False when they can't be read now; the ones read before stay. */
  async readRoles(): Promise<boolean> {
    const turn = ++this.readingRoles;
    if (!this.mayReadRoles()) {
      this.roles.set(null);
      return false;
    }
    try {
      const r = await this.api.get<{ items: StaffRole[] }>('/staff/roles');
      if (turn === this.readingRoles) {
        this.roles.set(r.items);
        this.rolesError.set('');
      }
      return true;
    } catch (e) {
      if (turn === this.readingRoles) this.rolesError.set(describeError(e));
      return false;
    }
  }
  /** Who has which offices. When one section can't be read, none is taken from this read: nobody is called without an office for nothing. */
  async readOffices(): Promise<void> {
    const turn = ++this.readingOffices;
    if (!this.mayReadOffices()) {
      this.offices.set(null);
      return;
    }
    try {
      const all = await Promise.all(this.sections().map(async (d) => ({ d, ...(await this.officeApi.holdings(d)) })));
      if (turn !== this.readingOffices) return;
      this.offices.set(all);
      this.officesError.set('');
    } catch (e) {
      if (turn === this.readingOffices) this.officesError.set(describeError(e));
    }
  }
}

/** A role change made here, with what offices and contacts were set before it. */
export interface MadeChange extends RoleEntry {
  at: string;
  setup: SetupBefore | null;
}

/**
 * The role changes made on this visit, so Put back also works for someone who can't open the Audit log, and gives back
 * exactly the offices and contacts a change took. In memory only, and gone with the person who made them: what somebody was
 * allowed to do never stays in the browser of a shared computer (26 Dec 2026; older versions of this page kept it there).
 */
@Injectable({ providedIn: 'root' })
export class RoleMemory {
  private readonly access = inject(AccessService);
  private owner = '';
  /** By person, the newest first. */
  private readonly made = signal<ReadonlyMap<string, readonly MadeChange[]>>(new Map());
  /** The times of the changes that Put back undid, by person. */
  private readonly undone = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());

  constructor() {
    drop('role-undo');
    drop('role-put-backs');
  }
  /** Another person at this computer starts with nothing. */
  private check(): void {
    const who = this.access.signedIn()?.id ?? '';
    if (who === this.owner) return;
    this.owner = who;
    this.made.set(new Map());
    this.undone.set(new Map());
  }

  add(personId: string, change: MadeChange): void {
    this.check();
    this.made.update((all) => new Map(all).set(personId, [change, ...(all.get(personId) ?? [])]));
  }
  of(personId: string): readonly MadeChange[] {
    return this.access.signedIn()?.id === this.owner ? (this.made().get(personId) ?? []) : [];
  }
  undoneOf(personId: string): ReadonlySet<string> {
    return (this.access.signedIn()?.id === this.owner && this.undone().get(personId)) || new Set<string>();
  }
  /** The offices and contacts there were before the change that Put back undoes, when it was made on this visit. */
  setupBefore(personId: string, was: RoleWas, roleNow: string | null): SetupBefore | null {
    return this.changeOf(personId, was, roleNow)?.setup ?? null;
  }
  private changeOf(personId: string, was: RoleWas, roleNow: string | null): MadeChange | undefined {
    return this.of(personId).find((c) => (c.before?.roleKey ?? null) === was.key && (c.after?.roleKey ?? null) === roleNow);
  }
  /** The change was put back: it is not offered again. */
  putBack(personId: string, was: RoleWas, roleThen: string | null): void {
    this.check();
    const change = this.changeOf(personId, was, roleThen);
    if (change)
      this.made.update((all) =>
        new Map(all).set(
          personId,
          (all.get(personId) ?? []).filter((c) => c !== change),
        ),
      );
    if (was.at) this.undone.update((all) => new Map(all).set(personId, new Set([...(all.get(personId) ?? []), was.at])));
  }
}
