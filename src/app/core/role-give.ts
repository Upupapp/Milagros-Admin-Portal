import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AccessService, type Scope, type TabGrant } from './access';
import type { PermissionUserDetail } from './admin-permissions-api';
import { ApiError, describeError, isStaleWrite } from './api-client';
import { contactActions } from './contacts-access';
import { CoordinationApi } from './coordination-api';
import { noAnswer } from './lost-answer';
import { OfficeAccessApi } from './office-access-api';
import { type RoleSetup, sectionsWithQueues, setUpRole } from './office-fill';
import { sameTicks } from './role-rules';
import type { RoleRecord } from './roles-api';
import { APPLY_ROLE_LABELS, StaffCreateApi } from './staff-create-api';

/** One person a role is given to. */
export interface GiveTo {
  /** Their person id. */
  id: string;
  name: string;
  /** The role they had on the page ('' for none). Someone who was given another one meanwhile is left alone. */
  had: string;
  /** That role itself, when it is known: the offices and contacts that came with it go with it. */
  before?: RoleSetup | null;
  /** The barangays (by name) that go with a barangay role; without them they keep the ones they have. */
  barangays?: readonly string[];
}
/** waiting, now: still to come. done: they have it. other: they have another role or no account any more. no: refused. unsure: no answer. */
export type GiveState = 'waiting' | 'now' | 'done' | 'other' | 'no' | 'unsure';
export interface GiveRow extends GiveTo {
  state: GiveState;
  /** Why not, or what is left to do for them. */
  words: string;
  /** What they could open, and where, before this. */
  was?: { tabs: Record<string, TabGrant>; scope: Scope };
}

/** Someone who covered the whole LGU and now has a role for barangays: the server gives them none by itself. */
const NO_BARANGAY = 'They have no barangay yet, so they see nothing: choose their barangays on their page.';

const MINUTE = 60_000;
/** Saves a minute that go out at most. The server stops at 120, and one person takes up to eight (their role, six offices, contacts). */
const MOST_SAVES = 100;

/**
 * Gives one role to several people, one after the other: the People tab of a role (new people, or the ones who hold it and
 * are behind), and the people of a role that is being deleted (R4, R5, R15, 26 Dec 2026). Each gets what giving a role in Admin
 * users gives: what they can do, their offices and their emergency contacts. It never hides what went wrong: every person
 * has a state and a reason, an answer that got lost is looked up instead of sent twice, and after a stop only the people
 * who are left are done. Provide it in the component that shows it.
 */
@Injectable()
export class RoleGiving {
  private readonly staff = inject(StaffCreateApi);
  private readonly offices = inject(OfficeAccessApi);
  private readonly coord = inject(CoordinationApi);
  private readonly access = inject(AccessService);

  readonly rows = signal<GiveRow[]>([]);
  readonly busy = signal(false);
  /** Seconds left of a short break: the server takes only so many saves a minute. */
  readonly pause = signal(0);
  /** Why it stopped before the last person; '' while it runs and after it went through. */
  readonly stopped = signal('');
  readonly done = computed(() => this.rows().filter((r) => r.state === 'done').length);
  /** The people who still don't have it. Whoever has it isn't sent a second time, so nobody gets the same notice twice. */
  readonly left = computed(() => this.rows().filter((r) => r.state === 'waiting' || r.state === 'no' || r.state === 'unsure'));
  /** Rounds that ended, also after "Try again" and when nobody got it: the page then reads again who has the role. */
  readonly rounds = signal(0);
  /** The number of the person being done now, for "3 of 12". */
  readonly at = computed(() => this.rows().findIndex((r) => r.state === 'now') + 1);
  private role: RoleRecord | null = null;
  private gone = false;
  private asked = false;
  private saves: number[] = [];

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
  }

  start(role: RoleRecord, people: readonly GiveTo[]): Promise<void> {
    this.role = role;
    this.rows.set(people.map((p) => ({ ...p, state: 'waiting', words: '' })));
    return this.goOn();
  }
  clear() {
    this.role = null;
    this.rows.set([]);
    this.stopped.set('');
  }
  /** After the person who is being done now, no further ones. */
  stop() {
    this.asked = true;
  }
  /** The people who are left, from the first one on. */
  async goOn(): Promise<void> {
    const role = this.role;
    if (!role || this.busy()) return;
    this.busy.set(true);
    this.stopped.set('');
    this.asked = false;
    try {
      for (const { id } of this.left()) {
        await this.room(role);
        if (this.gone) return;
        if (this.asked) {
          this.stopped.set('You stopped it.');
          return;
        }
        this.put(id, { state: 'now', words: '' });
        const why = await this.one(id, role);
        if (why) {
          this.stopped.set(why);
          return;
        }
      }
    } finally {
      this.busy.set(false);
      this.pause.set(0);
      this.rounds.update((n) => n + 1);
    }
  }

  private row(id: string): GiveRow {
    return this.rows().find((r) => r.id === id)!;
  }
  private put(id: string, change: Partial<GiveRow>) {
    this.rows.update((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  }
  /** One person. Answers why everybody after them has to wait too, or '' to go on. */
  private async one(id: string, role: RoleRecord): Promise<string> {
    let lost = 0,
      stale = 0,
      missing = 0;
    for (;;) {
      let there = false;
      try {
        const now = await this.staff.current(id),
          row = this.row(id),
          has = now.role_key ?? '';
        there = true;
        if (has !== row.had && has !== role.key) {
          this.put(id, {
            state: 'other',
            words: now.role
              ? `Somebody gave them the role ${now.role} meanwhile, so they were left as they are.`
              : 'Somebody took their role away meanwhile, so they were left as they are.',
          });
          return '';
        }
        const was = row.was ?? { tabs: now.person?.tabs ?? {}, scope: now.scope };
        this.put(id, { was });
        const given = this.hasIt(now, row, role) ? now : await this.send(row, role, now.version);
        const set = await setUpRole(
          { offices: this.offices, coord: this.coord },
          { personId: given.person_id, tabs: given.person?.tabs ?? {}, scope: given.scope, disabled: !!given.disabled_at },
          role,
          { superAdmin: this.asSuperAdmin(), from: row.before ? { ...row.before, ...was } : null },
        );
        this.count(role);
        const nowhere = Array.isArray(given.scope) && !given.scope.length ? NO_BARANGAY : '';
        this.put(id, { state: 'done', words: [nowhere, set.left].filter(Boolean).join(' ') });
        return '';
      } catch (e) {
        if (this.gone) return '';
        // The server asks for a short break: the same person again after it.
        if (e instanceof ApiError && e.code === 'RATE_LIMITED') {
          await this.wait(e.retryAfter && e.retryAfter > 0 ? e.retryAfter : 60);
          if (this.gone) return '';
          if (!this.asked) continue;
          this.put(id, { state: 'waiting', words: '' });
          return 'You stopped it.';
        }
        // Someone saved this person in the same moment: they are read again, and judged by what they have now.
        if (isStaleWrite(e) && stale++ < 2) continue;
        if (noAnswer(e)) {
          // The answer got lost: one more look says whether it was saved.
          if (lost++ < 1) continue;
          this.put(id, { state: 'unsure', words: "We don't know yet whether they have it." });
          return 'The server gives no answer. Check your connection, then go on.';
        }
        const code = e instanceof ApiError ? e.code : '';
        if (code === 'NOT_FOUND') {
          // Their account was still there a moment ago, so it is the role that is gone: one more look tells the two apart.
          if (there && missing++ < 1) continue;
          if (there) {
            this.put(id, { state: 'waiting', words: '' });
            return `The role ${role.title} was deleted meanwhile, so nobody can get it any more. Close this and choose another role.`;
          }
          // Nobody is left to give it to, so nobody waits for them either.
          this.put(id, { state: 'other', words: 'This account was deleted meanwhile.' });
          return '';
        }
        this.put(id, {
          state: 'no',
          words:
            code === 'SELF_EDIT'
              ? 'This is your own account: somebody else has to give you another role.'
              : describeError(e, APPLY_ROLE_LABELS),
        });
        // Signed out, or not allowed to give roles at all: the next one would be refused as well.
        return e instanceof ApiError && (e.status === 401 || code === 'MISSING_ACTION' || code === 'NO_ACCESS') ? describeError(e) : '';
      }
    }
  }
  private send(row: GiveRow, role: RoleRecord, version: number): Promise<PermissionUserDetail> {
    return this.staff.applyRole(row.id, role.key, version, role.scope === 'barangay' ? row.barangays : undefined);
  }
  /** They have exactly what the role gives, also when it was saved and only the answer got lost: it isn't sent again. */
  private hasIt(now: PermissionUserDetail, row: GiveRow, role: RoleRecord): boolean {
    if (now.role_key !== role.key) return false;
    const places =
      role.scope === 'lgu'
        ? now.scope === 'lgu'
        : Array.isArray(now.scope) &&
          (!row.barangays?.length ||
            (row.barangays.length === now.scope.length && row.barangays.every((b) => (now.scope as string[]).includes(b))));
    return places && now.role === role.title && sameTicks(now.person?.tabs, role.grant);
  }
  private asSuperAdmin() {
    return !!this.access.signedIn()?.superAdmin && !this.access.viewingAs();
  }

  /** The saves one person takes, at most. */
  private cost(role: RoleRecord) {
    return 1 + sectionsWithQueues(role.grant ?? {}).length + (contactActions(role.grant).includes('View') ? 1 : 0);
  }
  private count(role: RoleRecord) {
    const at = Date.now();
    this.saves.push(...Array.from({ length: this.cost(role) }, () => at));
  }
  /** Waits until the next person fits into this minute, so the server never refuses somebody halfway. */
  private async room(role: RoleRecord) {
    const at = Date.now();
    this.saves = this.saves.filter((t) => at - t < MINUTE);
    const over = this.saves.length + this.cost(role) - MOST_SAVES;
    if (over > 0) await this.wait(Math.ceil((this.saves[Math.min(over, this.saves.length) - 1] + MINUTE - at) / 1000));
  }
  private async wait(seconds: number) {
    for (let s = Math.max(1, Math.round(seconds)); s > 0 && !this.gone && !this.asked; s--) {
      this.pause.set(s);
      await new Promise((r) => setTimeout(r, 1000));
    }
    this.pause.set(0);
  }
}
