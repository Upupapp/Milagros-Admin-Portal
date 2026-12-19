import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import { can, canOpenSub, type Person } from './access';
import { CoordinationApi } from './coordination-api';

/**
 * Office, warehouse, receiving-centre and event assignments (IG-09, P1-PRE-01).
 *
 * The backend keeps one explicit assignment row per staff member and function. A work queue in that function only
 * shows records from the assigned offices: a staff member with the function grant but no row sees an empty queue
 * (`command/access.ts`: "no office row = no offices"). The Super Admin is never restricted. An assignment grants no
 * action, and a grant gives no assignment; who gets which office is the LGU's decision (Q-01), not this code's.
 *
 * Writes (`PUT`, each with `expected_version`):
 * - Command & response   `/staff/command-office-access/:personId`    offices + events (null = every event)
 * - Advisories & alerts  `/staff/alert-office-access/:personId`      offices
 * - Damage & needs       `/staff/damage-office-access/:personId`     offices
 * - Reports & executive  `/staff/report-office-access/:personId`     offices
 *   (these four need Grant and Revoke on Access control › Permissions)
 * - Evacuee monitoring   `/staff/evacuation-office-access/:profileId` offices + receiving centres (actual Super Admin)
 * - Relief & logistics   `/staff/relief-access/:profileId`          offices + warehouses (actual Super Admin)
 *
 * Reads (`GET`, paged): each function lists its current rows with the `version` to send and `updated_at`, plus the
 * office catalogue, from the same path without the person id. The first four need View on Access control ›
 * Permissions; evacuation (`/staff/evacuation-office-access`) and relief (`/staff/relief-access`) need the actual
 * Super Admin, like their writes. `GET /staff/relief-access-targets/:person_id` gives the staff profile id the
 * evacuation and relief writes take. A person with no row has version 0. A save sent with a stale version comes back
 * as 409 VERSION_CONFLICT with `details.actual`, so a stale reading can never overwrite someone else's change.
 *
 * The backend also refuses (403) a write for oneself, for the Super Admin, or while viewing as someone else.
 */

export type OfficeDomain = 'command' | 'alert' | 'damage' | 'report' | 'evacuation' | 'relief';
export type TargetKind = 'events' | 'centres' | 'warehouses';

export interface DomainSpec {
  key: OfficeDomain;
  /** The Sakuna function (item) the queue belongs to. */
  item: string;
  /** Its sub function slug. */
  slug: string;
  /**
   * The section's name as the sidebar shows it (owner, 19 Dec 2026: one name per section on every Access control page).
   * `item` stays the access item's own name, used in grants.
   */
  label: string;
  /** What the assignment scopes, in the queue's words. */
  queue: string;
  /** Where that queue opens in the portal. */
  queuePath: string;
  /** The read (GET) of every current row in this function. */
  listPath: string;
  extra: TargetKind | null;
  /** The backend accepts only the actual Super Admin (not viewing as someone). */
  superAdminOnly: boolean;
}

export const DOMAINS: readonly DomainSpec[] = [
  {
    key: 'command',
    label: 'Incident reports',
    item: 'Command & response',
    slug: 'command-and-response',
    queue: 'incident queue',
    queuePath: '/sakuna/command-and-response/queue',
    listPath: '/staff/command-office-access',
    extra: 'events',
    superAdminOnly: false,
  },
  {
    key: 'alert',
    label: 'Advisories & alerts',
    item: 'Advisories & alerts',
    slug: 'advisories-and-alerts',
    queue: 'advisory registry',
    queuePath: '/sakuna/advisories-and-alerts',
    listPath: '/staff/alert-office-access',
    extra: null,
    superAdminOnly: false,
  },
  {
    key: 'damage',
    label: 'Damage & needs',
    item: 'Damage & needs',
    slug: 'damage-and-needs',
    queue: 'assessment registry',
    queuePath: '/sakuna/damage-and-needs',
    listPath: '/staff/damage-office-access',
    extra: null,
    superAdminOnly: false,
  },
  {
    key: 'report',
    label: 'Reports',
    item: 'Reports & executive',
    slug: 'reports-and-executive',
    queue: 'report library',
    queuePath: '/sakuna/reports-and-executive',
    listPath: '/staff/report-office-access',
    extra: null,
    superAdminOnly: false,
  },
  {
    key: 'evacuation',
    label: 'Evacuees',
    item: 'Evacuee monitoring',
    slug: 'evacuee-monitoring',
    queue: 'evacuee registry and receiving inbox',
    queuePath: '/sakuna/evacuee-monitoring',
    listPath: '/staff/evacuation-office-access',
    extra: 'centres',
    superAdminOnly: true,
  },
  {
    key: 'relief',
    label: 'Relief & logistics',
    item: 'Relief & logistics',
    slug: 'relief-and-logistics',
    queue: 'stock and relief work',
    queuePath: '/sakuna/relief-and-logistics',
    listPath: '/staff/relief-access',
    extra: 'warehouses',
    superAdminOnly: true,
  },
];
export const domainSpec = (key: string): DomainSpec | undefined => DOMAINS.find((d) => d.key === key);

/** One staff member's current assignment in one function. `extra` is events, receiving centres or warehouses. */
export interface Holding {
  person_id: string;
  office_ids: string[];
  /** Command events: null = every event (the backend default). Centres / warehouses: a list. */
  extra: string[] | null;
  /** The version to send as `expected_version` (0 = no row yet). */
  version: number;
  /** When the row last changed (ISO), or null when there is no row. */
  at: string | null;
}
export const noHolding = (person_id: string, domain: DomainSpec): Holding => ({
  person_id,
  office_ids: [],
  extra: domain.extra === 'events' ? null : [],
  version: 0,
  at: null,
});

/** One row of a function's GET list, as the backend sends it. */
export interface AccessItem {
  person_id: string;
  office_ids: string[];
  version: number;
  updated_at: string;
  event_ids?: string[] | null;
  receiving_centre_ids?: string[];
  warehouse_ids?: string[];
}
export interface AccessList {
  items: AccessItem[];
  offices: Ref[];
  next_cursor: string | null;
}

/** The current holding from one row of the function's list. */
export function holdingFromItem(item: AccessItem, domain: DomainSpec): Holding {
  const sorted = (v: string[] | undefined) => [...(v ?? [])].sort();
  const extra =
    domain.extra === 'events'
      ? item.event_ids == null
        ? null
        : sorted(item.event_ids)
      : domain.extra === 'centres'
        ? sorted(item.receiving_centre_ids)
        : domain.extra === 'warehouses'
          ? sorted(item.warehouse_ids)
          : [];
  return { person_id: item.person_id, office_ids: sorted(item.office_ids), extra, version: item.version, at: item.updated_at };
}

/** Who may open Office assignments: View on Permissions for the rows, and Admin users for the staff list. */
export function officeAccessGate(p: Person): 'ok' | 'permissions' | 'admin-users' {
  if (!canOpenSub(p, 'access', 'permissions') || !can(p, 'access', 'Permissions', 'View')) return 'permissions';
  if (!canOpenSub(p, 'access', 'admin-users')) return 'admin-users';
  return 'ok';
}

/**
 * Whether the server lets this person read one Sakuna section's lists: its sub function and View on its item, as the
 * section's routes check (`/staff/command-events`, `/staff/centre-profiles`, `/staff/relief-context`,
 * `/staff/coordination-context`). A list they can't read is not asked for (live test, 19 Dec 2026).
 */
export function readsSakuna(p: Person, item: string, slug: string): boolean {
  return canOpenSub(p, 'sakuna', slug) && can(p, 'sakuna', item, 'View');
}

/**
 * Whether the server lets this person read the Coordination directory's context (`GET /staff/coordination-context`:
 * Sakuna › Coordination directory and View on it, Milagros-Backend coordination/service.ts `access`). Anyone else gets
 * a 403 there, so it is not asked (live test, 19 Dec 2026).
 */
export const readsDirectory = (p: Person) => readsSakuna(p, 'Coordination directory', 'coordination-directory');

/** Whether the server lets this person read the Office assignments lists, each with every office (View on Permissions). */
export function readsOfficeLists(p: Person): boolean {
  return canOpenSub(p, 'access', 'permissions') && can(p, 'access', 'Permissions', 'View');
}

/** Whether the person can open the function's queue at all (sub function plus View). */
export function hasFunction(p: Pick<Person, 'superAdmin' | 'tabs'>, domain: DomainSpec): boolean {
  if (p.superAdmin) return true;
  const t = p.tabs['sakuna'];
  return !!t && t.subs.includes(domain.slug) && (t.items[domain.item]?.includes('View') ?? false);
}

export interface AssignmentDraft {
  office_ids: string[];
  extra: string[] | null;
}
export interface AssignmentChange {
  kind: 'office' | TargetKind | 'all-events';
  id: string;
  give: boolean;
}

/** What a save would give and take away, compared with the current holding. */
export function assignmentChanges(before: AssignmentDraft, after: AssignmentDraft, extra: TargetKind | null): AssignmentChange[] {
  const out: AssignmentChange[] = [];
  const diff = (kind: AssignmentChange['kind'], a: string[], b: string[]) => {
    for (const id of b) if (!a.includes(id)) out.push({ kind, id, give: true });
    for (const id of a) if (!b.includes(id)) out.push({ kind, id, give: false });
  };
  diff('office', before.office_ids, after.office_ids);
  if (extra === 'events') {
    if (before.extra === null && after.extra !== null) out.push({ kind: 'all-events', id: '', give: false });
    if (before.extra !== null && after.extra === null) out.push({ kind: 'all-events', id: '', give: true });
    diff('events', before.extra ?? [], after.extra ?? []);
  } else if (extra) diff(extra, before.extra ?? [], after.extra ?? []);
  return out;
}

export interface Ref {
  id: string;
  name: string;
  office_id?: string;
}
export interface OfficeRefs {
  offices: Ref[];
  events: Ref[];
  centres: Ref[];
  warehouses: Ref[];
  /** Lists the account cannot read (shown by reference only). */
  missing: string[];
  /** Lists longer than this screen reads (only the first REF_LIMIT are offered). */
  partial: string[];
}

export interface StaffRow {
  id: string;
  person_id: string;
  name: string;
  email: string | null;
  role: string;
  /** The role last given (to fill their office from the role's office). */
  role_key?: string | null;
  super_admin: boolean;
  disabled_at: string | null;
  person?: Pick<Person, 'superAdmin' | 'tabs'>;
}
export interface ReliefTarget {
  contract: 'S07-RELIEF-ACCESS-1';
  target: { user_id: string; person_id: string; profile_id: string; disabled: boolean };
  access: { id: string | null; version: number; office_ids: string[]; warehouse_ids: string[] };
  capabilities: { assign: { allowed: boolean; reasons: { code: string; detail: string }[] } };
}

/** The signed-in person's own assignment in one function: null = unrestricted (Super Admin). */
export interface OwnScope {
  offices: number | null;
  extra: number | null;
}

const MAX_PAGES = 20;
/** Events and receiving centres are read 50 at a time, up to this many. */
export const REF_LIMIT = MAX_PAGES * 50;

@Injectable({ providedIn: 'root' })
export class OfficeAccessApi {
  private readonly client = inject(ApiClient);
  private readonly coord = inject(CoordinationApi);

  /** Every staff member, with their access tree (to tell who has the function). */
  async staff(signal?: AbortSignal): Promise<StaffRow[]> {
    const out: StaffRow[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<{ items: StaffRow[]; next_cursor: string | null }>('/staff/users', {
        query: { include: 'access', limit: 50, cursor },
        signal,
      });
      out.push(...page.items);
      if (!page.next_cursor) return out;
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'OFFICE_ACCESS_LIMIT', 'Too many staff to list here');
  }

  /** Who holds what in one function, from its own read. A partial read is an error, never a short list. */
  async holdings(domain: DomainSpec, signal?: AbortSignal): Promise<{ holdings: Map<string, Holding>; offices: Ref[] }> {
    const out = new Map<string, Holding>();
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<AccessList>(domain.listPath, { query: { limit: 100, cursor }, signal });
      for (const item of page.items) out.set(item.person_id, holdingFromItem(item, domain));
      if (!page.next_cursor) return { holdings: out, offices: page.offices.map((o) => ({ id: o.id, name: o.name })) };
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'OFFICE_ACCESS_LIMIT', 'Too many assignments to list here');
  }

  /**
   * Owner (17 Dec 2026): "super admin can do everything". The server opens a relief office or warehouse only to whoever
   * holds an explicit row for it, the Super Admin included, so a Super Admin was stuck at "Choose the program" and at
   * the QR hand-out. This gives the signed-in Super Admin every office and every warehouse in one save, keeping any they
   * hold. Only the actual Super Admin may save it (the server checks). Returns true when it saved a change.
   */
  async openReliefToSelf(personId: string, signal?: AbortSignal): Promise<boolean> {
    const target = await this.reliefTarget(personId, signal);
    const offices = new Set([...target.access.office_ids, ...(await this.offices(signal)).map((o) => o.id)]);
    const ctx = await this.client.get<{ inventory: { warehouses: { id: string; office_id: string }[] } }>('/staff/relief-context', {
      signal,
    });
    const warehouses = new Set([
      ...target.access.warehouse_ids,
      ...ctx.inventory.warehouses.filter((w) => offices.has(w.office_id)).map((w) => w.id),
    ]);
    const officeIds = [...offices].sort().slice(0, 100),
      warehouseIds = [...warehouses]
        .filter(
          (id) =>
            ctx.inventory.warehouses.some((w) => w.id === id && officeIds.includes(w.office_id)) ||
            target.access.warehouse_ids.includes(id),
        )
        .sort()
        .slice(0, 100);
    const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
    if (same(officeIds, target.access.office_ids) && same(warehouseIds, target.access.warehouse_ids)) return false;
    await this.client.put('/staff/relief-access/' + encodeURIComponent(target.target.profile_id), {
      expected_version: target.access.version,
      office_ids: officeIds,
      warehouse_ids: warehouseIds,
    });
    return true;
  }

  /** Relief's own read: the current row and the staff profile id the evacuation and relief writes take. */
  reliefTarget(personId: string, signal?: AbortSignal) {
    return this.client.get<ReliefTarget>('/staff/relief-access-targets/' + encodeURIComponent(personId), { signal });
  }

  /**
   * Saves one assignment. Evacuation and relief take the staff profile id: pass it when known (the Offices page reads
   * it), or null to have it read here. Never a staff user's id.
   * Returns the new version.
   */
  async save(domain: DomainSpec, personId: string, profileId: string | null, version: number, draft: AssignmentDraft): Promise<number> {
    const offices = [...new Set(draft.office_ids)].sort();
    const extra = draft.extra === null ? null : [...new Set(draft.extra)].sort();
    const by = (path: string) => path + encodeURIComponent(personId);
    // Null: read the staff profile id here (live test, 19 Dec 2026: a staff user's id is not their profile id, and the
    // evacuation and relief routes refused it with 404).
    const byProfile = async (path: string) => {
      const id = profileId ?? (await this.reliefTarget(personId)).target.profile_id;
      if (!id) throw new ApiError(0, 'PROFILE_REQUIRED', 'The staff profile could not be read');
      return path + encodeURIComponent(id);
    };
    let r: { version: number };
    switch (domain.key) {
      case 'command':
        r = await this.client.put(by('/staff/command-office-access/'), {
          expected_version: version,
          office_ids: offices,
          event_ids: extra,
        });
        break;
      case 'alert':
        r = await this.client.put(by('/staff/alert-office-access/'), { expected_version: version, office_ids: offices });
        break;
      case 'damage':
        r = await this.client.put(by('/staff/damage-office-access/'), { expected_version: version, office_ids: offices });
        break;
      case 'report':
        r = await this.client.put(by('/staff/report-office-access/'), { expected_version: version, office_ids: offices });
        break;
      case 'evacuation':
        r = await this.client.put(await byProfile('/staff/evacuation-office-access/'), {
          expected_version: version,
          office_ids: offices,
          receiving_centre_ids: extra ?? [],
        });
        break;
      case 'relief':
        r = await this.client.put(await byProfile('/staff/relief-access/'), {
          expected_version: version,
          office_ids: offices,
          warehouse_ids: extra ?? [],
        });
        break;
    }
    return r.version;
  }

  /**
   * The offices, events, receiving centres and warehouses to choose from. Each list is read from a route that gives
   * the Super Admin everything; a list the account cannot read is named in `missing`, never filled with samples.
   * Given the person, a list the server would refuse them is named in `missing` without asking for it.
   */
  async references(signal?: AbortSignal, me?: Person): Promise<OfficeRefs> {
    const missing: string[] = [],
      partial: string[] = [];
    const reads = (item: string, slug: string) => !me || readsSakuna(me, item, slug);
    const attempt = async <T>(what: string, run: () => Promise<T>, fallback: T, readable = true): Promise<T> => {
      if (!readable) {
        missing.push(what);
        return fallback;
      }
      try {
        return await run();
      } catch (e) {
        if (e instanceof ApiError && [401].includes(e.status)) throw e;
        missing.push(what);
        return fallback;
      }
    };
    const listed = async <T>(what: string, path: string) => {
      const r = await this.all<T>(path, signal);
      if (r.more) partial.push(what);
      return r.items;
    };
    const offices = await attempt('offices', () => this.offices(signal), [] as Ref[]);
    const events = await attempt(
      'events',
      () => listed<{ id: string; name: string }>('events', '/staff/command-events'),
      [] as Ref[],
      reads('Command & response', 'command-and-response'),
    );
    const centres = await attempt(
      'receiving centers',
      async () =>
        (await listed<{ id: string; state?: { profile?: { name?: string } } }>('receiving centers', '/staff/centre-profiles')).map((c) => ({
          id: c.id,
          name: c.state?.profile?.name ?? c.id,
        })),
      [] as Ref[],
      reads('Centre profiles', 'centre-profiles'),
    );
    const warehouses = await attempt(
      'warehouses',
      async () =>
        (
          await this.client.get<{ inventory: { warehouses: { id: string; name: string; office_id: string }[] } }>('/staff/relief-context', {
            signal,
          })
        ).inventory.warehouses.map((w) => ({ id: w.id, name: w.name, office_id: w.office_id })),
      [] as Ref[],
      reads('Relief & logistics', 'relief-and-logistics'),
    );
    return {
      offices: sortRefs(offices),
      events: sortRefs(events),
      centres: sortRefs(centres),
      warehouses: sortRefs(warehouses),
      missing,
      partial,
    };
  }

  /** The signed-in person's own assignment in one function, from that function's context route. */
  async ownScope(domain: DomainSpec, signal?: AbortSignal): Promise<OwnScope> {
    const n = (v: unknown) => (Array.isArray(v) ? v.length : null);
    switch (domain.key) {
      case 'command': {
        const c = await this.client.get<{ offices: Ref[]; event_ids: string[] | null }>('/staff/command-context', { signal });
        return { offices: c.offices.length, extra: n(c.event_ids) };
      }
      case 'alert':
        return { offices: (await this.client.get<{ offices: Ref[] }>('/staff/alert-context', { signal })).offices.length, extra: null };
      case 'damage':
        return {
          offices: (await this.client.get<{ office_ids: string[] }>('/staff/damage-context', { signal })).office_ids.length,
          extra: null,
        };
      case 'report':
        return {
          offices: (await this.client.get<{ offices: Ref[] }>('/staff/disaster-report-context', { signal })).offices.length,
          extra: null,
        };
      case 'evacuation': {
        const c = await this.client.get<{ office_ids: string[] | null; receiving_centre_ids: string[] | null }>(
          '/staff/evacuation-context',
          { signal },
        );
        return { offices: n(c.office_ids), extra: n(c.receiving_centre_ids) };
      }
      case 'relief': {
        const c = await this.client.get<{ office_ids: string[] | null; warehouse_ids: string[] | null }>('/staff/relief-context', {
          signal,
        });
        return { offices: n(c.office_ids), extra: n(c.warehouse_ids) };
      }
    }
  }

  /**
   * The office catalogue: the assignment reads give every office to anyone with View on Permissions; the Sakuna
   * context routes (every office for the Super Admin) are the fallback. Roles › Offices reads it too (option A).
   */
  async offices(signal?: AbortSignal): Promise<Ref[]> {
    const reads: (() => Promise<Ref[]>)[] = [
      ...DOMAINS.filter((d) => !d.superAdminOnly).map(
        (d) => async () => (await this.client.get<AccessList>(d.listPath, { query: { limit: 1 }, signal })).offices,
      ),
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/command-context', { signal })).offices,
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/alert-context', { signal })).offices,
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/disaster-report-context', { signal })).offices,
      async () => (await this.all<Ref>('/staff/evacuation-offices', signal)).items,
    ];
    let last: unknown;
    for (const read of reads) {
      try {
        return (await read()).map((o) => ({ id: o.id, name: o.name }));
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) throw e;
        last = e;
      }
    }
    throw last;
  }

  /**
   * Every office by name, for the Access control pages' pickers and summaries (Roles, New role, Create staff account),
   * from a list this person can read (live test, 19 Dec 2026): the Coordination directory's choices for someone who may
   * open the directory, as before (so the Super Admin sees the same list), else the Office assignments lists (View on
   * Permissions). Anyone else gets no list, and no read the server would refuse.
   */
  async officeChoices(me: Person, signal?: AbortSignal): Promise<Ref[]> {
    if (readsDirectory(me)) return ((await this.coord.context(signal)).choices?.offices ?? []).map((o) => ({ id: o.id, name: o.name }));
    if (readsOfficeLists(me)) return this.offices(signal);
    return [];
  }

  /** Up to REF_LIMIT items; `more` says the list goes on, so the screen says so instead of stopping silently. */
  private async all<T>(path: string, signal?: AbortSignal): Promise<{ items: T[]; more: boolean }> {
    const out: T[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<{ items: T[]; next_cursor: string | null }>(path, { query: { limit: 50, cursor }, signal });
      out.push(...page.items);
      if (!page.next_cursor) return { items: out, more: false };
      cursor = page.next_cursor;
    }
    return { items: out, more: true };
  }
}

const sortRefs = (refs: Ref[]) => [...refs].sort((a, b) => a.name.localeCompare(b.name));
