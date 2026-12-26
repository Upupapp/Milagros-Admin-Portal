import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AccessService } from './access';
import type { PermissionUser } from './admin-permissions-api';
import { describeError } from './api-client';
import { contactActions } from './contacts-access';
import { CoordinationApi, type CoordinationScope } from './coordination-api';
import { OfficeAccessApi, type Ref } from './office-access-api';
import { roleGives, sectionsWithQueues } from './office-fill';
import { accessGap, barangayChange, listWords, someNames } from './role-rules';
import { type RoleOfficeKey, type RoleRecord, RolesApi } from './roles-api';

/** How someone who holds a role differs from what it gives now. */
export interface Behind {
  /** In words: "Not yet: Payments. Also: Sakuna". */
  words: string;
  /** Sections they have beyond the role: giving it again takes these away. */
  more: string[];
}
/** Someone who holds a role, as its People and the question after a save show them. */
export interface Holder {
  id: string;
  name: string;
  email: string;
  places: string;
  /** Their account is turned off. */
  off: boolean;
  behind: Behind | null;
  /** They can be given the role again: something differs, and it isn't one's own account. */
  can: boolean;
  /** Something of their own would go with it, or all their barangays: only when somebody says so on purpose. */
  own: boolean;
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Whose contacts are looked at one by one; more people than this hold no role in a town of 27 barangays. */
const MOST_CONTACTS = 60,
  AT_ONCE = 4;

/**
 * Who holds a role, and who of them has something else than it gives now (R5, R19, R28, 26 Dec 2026). A role is a preset:
 * changing it reaches nobody who holds it already, so the page has to say who is behind, also in their offices and
 * their emergency contacts, which no other page compares. Provide it in the page about roles.
 */
@Injectable()
export class RoleBehind {
  private readonly rolesApi = inject(RolesApi);
  private readonly officeApi = inject(OfficeAccessApi);
  private readonly coord = inject(CoordinationApi);
  private readonly access = inject(AccessService);
  private readonly abort = new AbortController();
  /** Everyone with a staff account; null until they were read. */
  readonly everyone = signal<PermissionUser[] | null>(null);
  readonly reading = signal(false);
  /** Why nobody can be named, in words. */
  readonly problem = signal('');
  readonly byId = computed(() => new Map((this.everyone() ?? []).map((u) => [u.person_id, u] as const)));
  readonly names = computed(() => new Map((this.everyone() ?? []).map((u) => [u.person_id, u.name] as const)));
  /** Offices by section and person, and contacts by person, for the role looked at last. */
  private readonly offices = signal<ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>>(new Map());
  private readonly areas = signal<ReadonlyMap<string, CoordinationScope | null>>(new Map());
  private turn = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
  }

  /** Reads everyone again. What was read before stays when it fails. */
  async readEveryone(): Promise<void> {
    if (this.reading()) return;
    this.reading.set(true);
    this.problem.set('');
    try {
      this.everyone.set(await this.rolesApi.everyone(this.abort.signal));
    } catch (e) {
      if (!this.abort.signal.aborted) this.problem.set("The staff accounts couldn't be read. " + describeError(e));
    } finally {
      this.reading.set(false);
    }
  }

  /**
   * The offices and contacts of the people who hold it, from the lists this person may read. What can't be read is not
   * compared: the page then says nothing about it, instead of something wrong.
   */
  async readSetup(role: RoleRecord): Promise<void> {
    const turn = ++this.turn,
      me = this.access.signedIn(),
      superAdmin = !!me?.superAdmin && !this.access.viewingAs();
    this.offices.set(new Map());
    this.areas.set(new Map());
    if (!role.holders.length) return;
    const reads = sectionsWithQueues(role.grant ?? {}).filter((d) => superAdmin || !d.superAdminOnly);
    await Promise.all(
      reads.map(async (d) => {
        const r = await this.officeApi.holdings(d, this.abort.signal).catch(() => null);
        if (!r || turn !== this.turn) return;
        const byPerson = new Map([...r.holdings].map(([id, h]) => [id, h.office_ids] as const));
        this.offices.update((all) => new Map(all).set(d.key, byPerson));
      }),
    );
    if (!superAdmin || !role.contacts || !contactActions(role.grant).includes('View') || role.holders.length > MOST_CONTACTS) return;
    const waiting = [...role.holders];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let id = waiting.shift(); id && turn === this.turn; id = waiting.shift()) {
          const person = id,
            a = await this.coord.assignment(person, this.abort.signal).catch(() => null);
          if (a && turn === this.turn) this.areas.update((all) => new Map(all).set(person, a.scope));
        }
      }),
    );
  }

  /** The people who hold this role and have something else than it gives, by person. */
  of(role: RoleRecord, officeList: readonly Ref[]): Map<string, Behind> {
    const out = new Map<string, Behind>();
    for (const id of role.holders) {
      const u = this.byId().get(id);
      if (!u?.person) continue;
      const gap = accessGap(u.person.tabs, role.grant),
        words: string[] = [];
      if (u.role !== role.title) words.push(`Still named “${u.role}”`);
      if (gap.less.length) words.push('Not yet: ' + listWords(gap.less));
      if (gap.more.length) words.push('Also: ' + listWords(gap.more));
      if (gap.other.length) words.push('Other pages or actions in ' + listWords(gap.other));
      if (role.scope === 'lgu' && u.scope !== 'lgu') words.push('Not the whole LGU yet');
      if (role.scope === 'barangay' && u.scope === 'lgu') words.push('Covers the whole LGU');
      const offices = sectionsWithQueues(role.grant ?? {}).filter((d) => {
        const list = this.offices().get(d.key),
          gives = list && roleGives(role, d, officeList),
          have = list?.get(id) ?? [];
        // Where the role itself sets nothing, giving it only fills what is empty: an office chosen for this person is theirs.
        return !!list && !!gives && (role.offices?.[d.key as RoleOfficeKey] ? !sameIds(gives, have) : !have.length && !!gives.length);
      });
      if (offices.length) words.push('Other offices for ' + listWords(offices.map((d) => d.label)));
      const c = role.contacts,
        area = this.areas().get(id);
      if (c && area !== undefined && !sameContacts(c, area)) words.push('Other emergency contacts');
      if (words.length) out.set(id, { words: words.join('. '), more: gap.more });
    }
    return out;
  }

  /** Everyone who holds it, first the ones something is the matter with, then by name. Empty until their names are known. */
  holders(role: RoleRecord, officeList: readonly Ref[]): Holder[] {
    if (!this.everyone()) return [];
    const gaps = this.of(role, officeList),
      me = this.access.signedIn()?.id;
    return role.holders
      .map((id): Holder => {
        const u = this.byId().get(id),
          behind = gaps.get(id) ?? null;
        return {
          id,
          name: u?.name ?? 'A staff member',
          email: u?.email ?? '',
          places: !u ? '' : u.scope === 'lgu' ? 'Whole LGU' : u.scope.length ? someNames(u.scope, 3) : 'None yet',
          off: !!u?.disabled_at,
          behind,
          can: !!behind && id !== me,
          own: !!behind?.more.length || !!u?.disabled_at || (!!u && barangayChange(u.scope, role.scope) === 'none'),
        };
      })
      .sort((a, b) => Number(!!b.behind) - Number(!!a.behind) || a.name.localeCompare(b.name));
  }
}

/** Barangays of a role that names none are each person's own, so they are no difference. */
const sameContacts = (c: NonNullable<RoleRecord['contacts']>, area: CoordinationScope | null) =>
  !!area &&
  area.lgu === c.lgu &&
  (c.lgu || (sameIds(c.office_ids, area.office_ids) && (!c.barangay_ids.length || sameIds(c.barangay_ids, area.barangay_ids))));
