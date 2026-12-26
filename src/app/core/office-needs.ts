import { Injectable, computed, inject, signal } from '@angular/core';
import { AccessService, can, canOpenSub, type TabGrant } from './access';
import { ApiClient, ApiError, describeError } from './api-client';
import { noAnswer } from './lost-answer';
import {
  DOMAINS,
  OfficeAccessApi,
  hasFunction,
  noHolding,
  type DomainSpec,
  type Holding,
  type Ref,
  type StaffRow,
} from './office-access-api';
import { officeFor, officeIdsFor, type RoleSetup } from './office-fill';
import { load, save } from './persist';
import { RolesApi } from './roles-api';

/**
 * Who has which offices (26 Dec 2026). In Sakuna, staff see only the records of the offices set for them, so someone who can
 * open a section but has no office there works in front of an empty list. This finds those people, says which office their role
 * gives them, and saves it for one person or for all of them (`pages/live/offices-overview.ts`).
 */

/** A staff account as the list of staff gives it. A row of Admin users fits too. */
export interface OfficeWho {
  person_id: string;
  super_admin: boolean;
  disabled_at: string | null;
  role_key?: string | null;
  person?: { tabs: Record<string, TabGrant> } | null;
}
type Held = Pick<Holding, 'office_ids'>;

/**
 * What one staff member has in one Sakuna section:
 * - `every`: the Super Admin, who sees every office's records
 * - `has`: opens the section and has an office there
 * - `needs`: opens the section and has no office, so its lists are empty for them
 * - `by-role`: the same, but their role is set to "No office" here on purpose
 * - `waiting`: has an office and can't open the section
 * - `closed`: can't open it and has no office
 * - `off`: the account is turned off, so nobody works with it, whatever it still has
 */
export type OfficeState = 'every' | 'has' | 'needs' | 'by-role' | 'waiting' | 'closed' | 'off';

export function officeState(who: OfficeWho, d: DomainSpec, held: Held | undefined, role?: RoleSetup | null): OfficeState {
  if (who.disabled_at) return 'off';
  if (who.super_admin) return 'every';
  const opens = !!who.person && hasFunction({ superAdmin: false, tabs: who.person.tabs }, d);
  if (held?.office_ids.length) return opens ? 'has' : 'waiting';
  if (!opens) return 'closed';
  // A role with no office of its own is saved as "No office" everywhere without anyone choosing it; that is no decision.
  return role?.office?.trim() && role.offices?.[d.key]?.mode === 'none' ? 'by-role' : 'needs';
}

/**
 * The people who can open a Sakuna section but have no office there, each with those sections: `.size` is the number the
 * overview shows. It reads nothing itself: give it the staff and the office lists the page has already.
 */
export function needingOffice(
  staff: readonly OfficeWho[],
  lists: readonly { d: DomainSpec; holdings: ReadonlyMap<string, Held> }[],
  roleOf: (key: string) => RoleSetup | null | undefined = () => null,
): Map<string, DomainSpec[]> {
  const out = new Map<string, DomainSpec[]>();
  for (const who of staff) {
    const role = who.role_key ? roleOf(who.role_key) : null;
    const where = lists.filter((l) => officeState(who, l.d, l.holdings.get(who.person_id), role) === 'needs').map((l) => l.d);
    if (where.length) out.set(who.person_id, where);
  }
  return out;
}

/** Why a role gives no office in a section, so one is chosen by hand. */
export type NoRoleOffice = 'unknown' | 'none' | 'unlisted';

/** The offices a role gives in one section, the same as when the role is given to someone (`office-fill.ts`). */
export function officesOfRole(
  d: DomainSpec,
  role: RoleSetup | null | undefined,
  offices: readonly Ref[],
): { ids: string[]; why: NoRoleOffice | '' } {
  if (!role) return { ids: [], why: 'unknown' };
  const own = officeFor(role.office ?? '', offices),
    set = role.offices?.[d.key];
  const given = set ? officeIdsFor(set, own, offices) : own ? [own.id] : null;
  const ids = (given ?? []).filter((id) => offices.some((o) => o.id === id));
  if (ids.length) return { ids, why: '' };
  return { ids, why: role.office?.trim() && !own ? 'unlisted' : 'none' };
}

/**
 * - `waiting`: not sent yet · `saving`: being sent · `saved`
 * - `had`: someone gave them an office in the meantime, so theirs was left alone
 * - `refused`: not saved, with the reason in `why`
 * - `unknown`: the answer got lost and the list couldn't be read either
 */
export type FillState = 'waiting' | 'saving' | 'saved' | 'had' | 'refused' | 'unknown';

/** One save: the offices one person gets in one section. */
export interface FillLine {
  person_id: string;
  name: string;
  d: DomainSpec;
  office_ids: string[];
  /** What stands beside the offices (disasters, receiving centers or warehouses): sent back as it was. */
  extra: string[] | null;
  version: number;
  state: FillState;
  why: string;
}
export interface FillIo {
  /** The staff profile that Evacuees and Relief & logistics are saved under. */
  profile(personId: string): Promise<string>;
  save(line: FillLine, profileId: string | null): Promise<void>;
  /** Who has which offices in one section now. */
  held(d: DomainSpec): Promise<ReadonlyMap<string, Holding>>;
}

const LOST = 'The connection dropped.';
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]);
/** The next save would get the same answer: signed out, too many tries, or no longer allowed to change offices. */
const endsRun = (e: unknown) =>
  e instanceof ApiError &&
  (e.status === 401 || e.status === 429 || (e.status === 403 && !['SELF_EDIT', 'SUPER_ADMIN_IMMUTABLE'].includes(e.code)));

/**
 * Gives offices to several people, one save after the other. Every save has its own answer, so what was done and what was
 * not is always known. A lost answer is never called a failure: the section's list is read again and says whether it was
 * saved. When that can't be read either the run stops, and `go()` later carries on where it stopped. Every save names the
 * version it was made on, so sending one again can't undo what someone else set meanwhile.
 */
export class OfficeFill {
  readonly lines = signal<readonly FillLine[]>([]);
  readonly running = signal(false);
  /** Why it stopped with something left to do; '' while it runs, and when every save has its answer. */
  readonly stopped = signal('');
  /** Saves without a final answer yet. */
  readonly left = computed(() => this.lines().filter((l) => ['waiting', 'saving', 'unknown'].includes(l.state)).length);
  private stopping = false;
  private over = false;
  private readonly profiles = new Map<string, string>();

  constructor(
    private readonly io: FillIo,
    lines: readonly FillLine[],
  ) {
    this.lines.set(lines);
  }

  /** Stops after the save that is being sent now. */
  stop() {
    this.stopping = true;
  }
  /** The page was left: what is being sent now is the last one. */
  leave() {
    this.over = true;
  }

  /** Saves what is still to do. Also carries on after a stop. */
  async go(): Promise<void> {
    if (this.running() || this.over) return;
    this.running.set(true);
    this.stopped.set('');
    this.stopping = false;
    try {
      const n = this.lines().length;
      // What has no answer yet may be saved already: that is looked up before anything is sent again.
      for (let i = 0; i < n; i++) if (this.lines()[i].state === 'unknown' && !(await this.lookUp(i))) return;
      for (let i = 0; i < n; i++) {
        if (this.lines()[i].state !== 'waiting') continue;
        if (this.over) return;
        if (this.stopping) {
          this.stopped.set('You stopped it.');
          return;
        }
        if (!(await this.send(i))) return;
      }
    } finally {
      this.running.set(false);
    }
  }

  private put(i: number, change: Partial<FillLine>) {
    this.lines.update((all) => all.map((l, at) => (at === i ? { ...l, why: '', ...change } : l)));
  }
  /** This one is not done, and the next would get the same answer. */
  private halt(i: number, e: unknown): false {
    this.put(i, { state: 'waiting' });
    this.stopped.set(noAnswer(e) ? LOST : describeError(e));
    return false;
  }

  /** One save. False when the run can't go on now. */
  private async send(i: number): Promise<boolean> {
    for (let again = false; ; again = true) {
      const line = this.lines()[i];
      this.put(i, { state: 'saving' });
      let profile: string | null = null;
      if (line.d.superAdminOnly)
        try {
          profile = this.profiles.get(line.person_id) ?? (await this.io.profile(line.person_id));
          this.profiles.set(line.person_id, profile);
        } catch (e) {
          // Nothing was sent yet, so this one is plainly not done.
          if (noAnswer(e) || endsRun(e)) return this.halt(i, e);
          this.put(i, { state: 'refused', why: describeError(e) });
          return true;
        }
      try {
        await this.io.save(line, profile);
        this.put(i, { state: 'saved' });
        return true;
      } catch (e) {
        const lost = noAnswer(e);
        if (!lost && endsRun(e)) return this.halt(i, e);
        if (!lost && (e as ApiError).code !== 'VERSION_CONFLICT') {
          this.put(i, { state: 'refused', why: describeError(e) });
          return true;
        }
        // It may be saved all the same, or someone else gave them an office just now: the list says which.
        if (!(await this.lookUp(i))) return false;
        if (this.lines()[i].state !== 'waiting') return true;
        if (again) {
          this.put(i, {
            state: 'refused',
            why: lost ? "The server couldn't save this one. Try it again later." : 'Someone else is changing it at the same time.',
          });
          return true;
        }
      }
    }
  }

  /** Reads the section again and says what became of one save. False when that can't be read now either. */
  private async lookUp(i: number): Promise<boolean> {
    const line = this.lines()[i];
    let held: Holding | undefined;
    try {
      held = (await this.io.held(line.d)).get(line.person_id);
    } catch (e) {
      this.put(i, { state: 'unknown' });
      this.stopped.set(noAnswer(e) ? LOST : describeError(e));
      return false;
    }
    const now = held?.office_ids ?? [];
    if (now.length) this.put(i, { state: same(now, line.office_ids) ? 'saved' : 'had' });
    else this.put(i, { state: 'waiting', version: held?.version ?? 0, extra: held ? held.extra : line.extra });
    return true;
  }
}

/** Sample mode (local build): the same three offices and the same place in this browser as a person's own Offices page. */
const SAMPLE_OFFICES: readonly Ref[] = [1, 2, 3].map((n) => ({ id: 'sample-office-' + n, name: 'Sample office ' + n }));
const SAMPLE_KEY = 'office-access-sample';
type SampleStore = Record<string, Holding>;

/** Reads and saves for the overview, and what the signed-in person may see and change there. */
@Injectable({ providedIn: 'root' })
export class OfficeNeedsApi implements FillIo {
  private readonly access = inject(AccessService);
  private readonly client = inject(ApiClient);
  private readonly offices = inject(OfficeAccessApi);
  private readonly rolesApi = inject(RolesApi);
  readonly live = this.access.mode === 'api';

  /** Signed in as themselves, not looking at the portal as someone else: the server saves nothing then. */
  private readonly actual = computed(() => !this.access.viewingAs() && this.access.signedIn()?.id === this.access.current().id);
  /** The Sakuna sections whose offices this person may see: Evacuees and Relief & logistics are the Super Admin's alone. */
  readonly sections = computed<readonly DomainSpec[]>(() => {
    const all = this.actual() && !!this.access.signedIn()?.superAdmin;
    return DOMAINS.filter((d) => all || !d.superAdminOnly);
  });
  /** The server asks for both: giving an office also replaces what was there. */
  readonly mayChange = computed(() => {
    const me = this.access.current();
    return this.actual() && can(me, 'access', 'Permissions', 'Grant') && can(me, 'access', 'Permissions', 'Revoke');
  });
  readonly mayReadRoles = computed(() => canOpenSub(this.access.current(), 'access', 'roles'));

  /** Every staff account with what it opens. A list that goes on past the last page is an error, never a short list. */
  async staff(signal?: AbortSignal): Promise<StaffRow[]> {
    if (!this.live)
      return this.access.all().map((p) => ({
        id: p.id,
        person_id: p.id,
        name: p.name,
        email: null,
        role: p.role,
        role_key: p.role,
        super_admin: p.superAdmin,
        disabled_at: null,
        person: p,
      }));
    const out: StaffRow[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = await this.client.get<{ items: StaffRow[]; next_cursor: string | null }>('/staff/users', {
        query: { include: 'access', limit: 500, cursor },
        signal,
      });
      out.push(...page.items);
      if (!page.next_cursor) return out;
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'OFFICE_ACCESS_LIMIT', 'There are too many staff accounts to list here.');
  }

  /** Who has which offices in one section, and the offices there are. */
  async section(d: DomainSpec, signal?: AbortSignal): Promise<{ holdings: Map<string, Holding>; offices: Ref[] }> {
    if (this.live) return this.offices.holdings(d, signal);
    const mine = Object.entries(load<SampleStore>(SAMPLE_KEY, {})).filter(([k]) => k.startsWith(d.key + ':'));
    return { holdings: new Map(mine.map(([, h]) => [h.person_id, h])), offices: [...SAMPLE_OFFICES] };
  }

  /** Each role's offices, by its key. */
  async roles(signal?: AbortSignal): Promise<Map<string, RoleSetup>> {
    if (this.live)
      return new Map((await this.rolesApi.list(signal)).items.map((r) => [r.key, { office: r.office, offices: r.offices ?? null }]));
    const titles = [...new Set(this.access.all().map((p) => p.role))].sort();
    return new Map(titles.map((t, i) => [t, { office: SAMPLE_OFFICES[i % SAMPLE_OFFICES.length].name }]));
  }

  async held(d: DomainSpec) {
    return (await this.section(d)).holdings;
  }
  async profile(personId: string): Promise<string> {
    if (!this.live) return personId;
    const t = (await this.offices.reliefTarget(personId)).target;
    if (t.person_id !== personId || !t.profile_id) throw new ApiError(409, 'TARGET_MISMATCH', "This staff account couldn't be read.");
    return t.profile_id;
  }
  async save(line: FillLine, profileId: string | null): Promise<void> {
    const draft = { office_ids: line.office_ids, extra: line.extra };
    if (this.live) {
      await this.offices.save(line.d, line.person_id, profileId, line.version, draft);
      return;
    }
    const store = load<SampleStore>(SAMPLE_KEY, {});
    store[line.d.key + ':' + line.person_id] = {
      person_id: line.person_id,
      ...draft,
      version: line.version + 1,
      at: new Date().toISOString(),
    };
    save(SAMPLE_KEY, store);
  }
}

/** A save to be made for someone who has nothing in a section yet. */
export function fillLine(who: Pick<StaffRow, 'person_id' | 'name'>, d: DomainSpec, office_ids: string[], held?: Holding): FillLine {
  const h = held ?? noHolding(who.person_id, d);
  return { person_id: who.person_id, name: who.name, d, office_ids, extra: h.extra, version: h.version, state: 'waiting', why: '' };
}

/** "Evacuees", "Evacuees and Reports", "Evacuees, Reports and Damage & needs". */
export const listed = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1));
