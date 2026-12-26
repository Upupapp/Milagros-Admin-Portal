import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { AccessService } from './access';
import type { PermissionUser } from './admin-permissions-api';
import { describeError } from './api-client';
import { contactActions } from './contacts-access';
import { CoordinationApi, type CoordinationScope } from './coordination-api';
import { OfficeAccessApi, type Ref } from './office-access-api';
import { givesEveryContact, officeFor, roleGives, sectionsWithQueues } from './office-fill';
import { notTheirs } from './refused-read';
import { accessGap, accessLost, accessShort, barangayChange, listWords, someNames } from './role-rules';
import { type RoleOfficeKey, type RoleRecord, RolesApi } from './roles-api';

/** How someone who holds a role differs from what it gives now. */
export interface Behind {
  /** In words: "Not yet: Payments. Also: Sakuna". */
  words: string;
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
  /**
   * Something of their own would go with it, or all their barangays, or something they don't have on purpose would come back:
   * only when somebody says so on purpose.
   */
  own: boolean;
  /** Of those: nothing of theirs goes, they only have less than the role gave before. */
  less: boolean;
  /** Of those: they cover the whole LGU and the role goes by barangay, so giving it leaves them without one, seeing nothing. */
  noBarangay: boolean;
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
  /** The offices and contacts of the people who hold it are on their way: until then nobody knows what is somebody's own. */
  readonly comparing = signal(false);
  /** Some of those offices or contacts couldn't be read just now: a difference there isn't shown, nor what is somebody's own. */
  readonly unread = signal(false);
  private turn = 0;
  private reads = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
  }

  /** Reads everyone again; the newest read counts. What was read before stays when it fails. */
  async readEveryone(): Promise<void> {
    const read = ++this.reads;
    this.reading.set(true);
    this.problem.set('');
    try {
      const all = await this.rolesApi.everyone(this.abort.signal);
      if (read === this.reads) this.everyone.set(all);
    } catch (e) {
      if (read === this.reads && !this.abort.signal.aborted) this.problem.set("The staff accounts couldn't be read. " + describeError(e));
    } finally {
      if (read === this.reads) this.reading.set(false);
    }
  }

  /**
   * The offices and contacts of the people who hold it, from the lists this person may read. What can't be read is not
   * compared: the page then says nothing about it, instead of something wrong. A list that is refused is one they can't change
   * either, so nothing there can go; any other failed read is said (`unread`), since giving the role replaces what stands there.
   */
  async readSetup(role: RoleRecord): Promise<void> {
    const turn = ++this.turn;
    this.comparing.set(true);
    try {
      await this.compare(role, turn);
    } finally {
      if (turn === this.turn) this.comparing.set(false);
    }
  }
  private async compare(role: RoleRecord, turn: number): Promise<void> {
    const me = this.access.signedIn(),
      superAdmin = !!me?.superAdmin && !this.access.viewingAs();
    this.offices.set(new Map());
    this.areas.set(new Map());
    this.unread.set(false);
    if (!role.holders.length) return;
    const failed = (e: unknown) => {
      if (turn === this.turn && !this.abort.signal.aborted && !notTheirs(e)) this.unread.set(true);
      return null;
    };
    const reads = sectionsWithQueues(role.grant ?? {}).filter((d) => superAdmin || !d.superAdminOnly);
    await Promise.all(
      reads.map(async (d) => {
        const r = await this.officeApi.holdings(d, this.abort.signal).catch(failed);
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
            a = await this.coord.assignment(person, this.abort.signal).catch(failed);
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
      if (words.length) out.set(id, { words: words.join('. ') });
    }
    return out;
  }

  /**
   * Something they have would go with the role though the role never gave it: ticked or chosen for them by hand. `before` is the
   * role as it was until its last changes, as far as this visit saw them. For a role that was changed on another day that isn't
   * known: then only a whole section beyond the role counts, and People says in words what else differs.
   */
  private own(u: PermissionUser, role: RoleRecord, officeList: readonly Ref[], before: readonly RoleRecord[]): boolean {
    if (u.disabled_at || barangayChange(u.scope, role.scope) === 'none') return true;
    const all = [role, ...before],
      lost = accessLost(
        u.person?.tabs,
        all.map((r) => r.grant),
      );
    if (lost.sections.length || !before.length) return lost.sections.length > 0;
    if (lost.inside.length) return true;
    const area = this.areas().get(u.person_id);
    if (role.contacts && area && !all.some((r) => cameWith(r, area, officeList))) return true;
    // Their offices go only where the role sets them; anywhere else the ones they have stay.
    return sectionsWithQueues(role.grant ?? {}).some((d) => {
      if (!role.offices?.[d.key as RoleOfficeKey]) return false;
      // Without the list of offices nobody can say which ones the role gave.
      const given = officeList.length ? all.flatMap((r) => roleGives(r, d, officeList) ?? []) : [];
      return (this.offices().get(d.key)?.get(u.person_id) ?? []).some((id) => !given.includes(id));
    });
  }
  /**
   * They have less than the role gave all along: somebody took it off for them, or it never reached them. Giving the role again
   * brings it all, so that isn't done unsaid either (26 Dec 2026: an approval taken off by hand would come back with a new page).
   * Known only for changes this visit saw. A section where they have no office at all was never filled: that is nobody's choice.
   */
  private short(u: PermissionUser, role: RoleRecord, officeList: readonly Ref[], before: readonly RoleRecord[]): boolean {
    if (!before.length || u.disabled_at) return false;
    const all = [role, ...before];
    if (all.every((r) => barangayChange(u.scope, r.scope) === 'whole')) return true;
    const ticks = all.map((r) => r.grant);
    if (accessShort(u.person?.tabs, ticks)) return true;
    return sectionsWithQueues(role.grant ?? {}).some((d) => {
      const have = this.offices().get(d.key)?.get(u.person_id) ?? [];
      if (!have.length || !role.offices?.[d.key as RoleOfficeKey]) return false;
      const given = all.map((r) => roleGives(r, d, officeList) ?? []);
      return given[0].some((id) => !have.includes(id) && given.every((ids) => ids.includes(id)));
    });
  }

  /** Everyone who holds it, first the ones something is the matter with, then by name. Empty until their names are known. */
  holders(role: RoleRecord, officeList: readonly Ref[], before: readonly RoleRecord[] = []): Holder[] {
    if (!this.everyone()) return [];
    const gaps = this.of(role, officeList),
      me = this.access.signedIn()?.id;
    return role.holders
      .map((id): Holder => {
        const u = this.byId().get(id),
          behind = gaps.get(id) ?? null,
          loses = !!u && this.own(u, role, officeList, before),
          short = !!u && !!behind && this.short(u, role, officeList, before);
        return {
          id,
          name: u?.name ?? 'A staff member',
          email: u?.email ?? '',
          places: !u ? '' : u.scope === 'lgu' ? 'Whole LGU' : u.scope.length ? someNames(u.scope, 3) : 'None yet',
          off: !!u?.disabled_at,
          behind: behind && short ? { words: behind.words + '. Less than the role gave before' } : behind,
          can: !!behind && id !== me,
          own: loses || short,
          less: short && !loses,
          noBarangay: !!u && barangayChange(u.scope, role.scope) === 'none',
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
/** Whether these contacts can have come with the role: the ones it sets or, where it sets none, those of its own office. */
function cameWith(r: RoleRecord, area: CoordinationScope, officeList: readonly Ref[]): boolean {
  if (r.contacts) return sameContacts(r.contacts, area);
  if (area.lgu) return givesEveryContact(r);
  const own = officeFor(r.office ?? '', officeList);
  return !own || sameIds(area.office_ids, [own.id]);
}
