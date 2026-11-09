import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import type { Person } from './access';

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
 * Reads: only relief has a direct read (`GET /staff/relief-access-targets/:person_id`, which also gives the staff
 * profile id the evacuation and relief writes need). The other rows have no GET, so who holds what is read from the
 * append-only audit log (`GET /staff/audit-log?action=…`): every write to these rows is audited, the newest entry per
 * person is the current row, and a version the entry does not carry is the number of real changes to that row
 * (insert = 1, each change +1; a no-change save writes no audit). A save sent with a stale version comes back as
 * 409 VERSION_CONFLICT with `details.actual`, so a wrong reading can never overwrite someone else's change.
 */

export type OfficeDomain = 'command' | 'alert' | 'damage' | 'report' | 'evacuation' | 'relief';
export type TargetKind = 'events' | 'centres' | 'warehouses';

export interface DomainSpec {
  key: OfficeDomain;
  /** The Sakuna function (item) the queue belongs to. */
  item: string;
  /** Its sub function slug. */
  slug: string;
  /** What the assignment scopes, in the queue's words. */
  queue: string;
  /** Where that queue opens in the portal. */
  queuePath: string;
  audit: string;
  extra: TargetKind | null;
  /** The backend accepts only the actual Super Admin (not viewing as someone). */
  superAdminOnly: boolean;
}

export const DOMAINS: readonly DomainSpec[] = [
  { key: 'command', item: 'Command & response', slug: 'command-and-response', queue: 'incident queue', queuePath: '/sakuna/command-and-response/queue', audit: 'command.office_access', extra: 'events', superAdminOnly: false },
  { key: 'alert', item: 'Advisories & alerts', slug: 'advisories-and-alerts', queue: 'advisory registry', queuePath: '/sakuna/advisories-and-alerts', audit: 'alert.office_access', extra: null, superAdminOnly: false },
  { key: 'damage', item: 'Damage & needs', slug: 'damage-and-needs', queue: 'assessment registry', queuePath: '/sakuna/damage-and-needs', audit: 'damage.office_access', extra: null, superAdminOnly: false },
  { key: 'report', item: 'Reports & executive', slug: 'reports-and-executive', queue: 'report library', queuePath: '/sakuna/reports-and-executive', audit: 'report.office_access', extra: null, superAdminOnly: false },
  { key: 'evacuation', item: 'Evacuee monitoring', slug: 'evacuee-monitoring', queue: 'evacuee registry and receiving inbox', queuePath: '/sakuna/evacuee-monitoring', audit: 'evacuation.assign_scope', extra: 'centres', superAdminOnly: true },
  { key: 'relief', item: 'Relief & logistics', slug: 'relief-and-logistics', queue: 'stock and relief work', queuePath: '/sakuna/relief-and-logistics', audit: 'relief.assign_scope', extra: 'warehouses', superAdminOnly: true },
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
  at: string | null;
  by: string | null;
}
export const noHolding = (person_id: string, domain: DomainSpec): Holding => ({ person_id, office_ids: [], extra: domain.extra === 'events' ? null : [], version: 0, at: null, by: null });

export interface AuditEntry {
  id: string; at: string; actor_label: string; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown;
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ids = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...(v as string[])].sort() : null);

/**
 * The current assignment per person from the audit entries of one function, newest first (the log's order).
 * Entries that do not have the expected shape are skipped, never guessed.
 */
export function holdingsFromAudit(entries: AuditEntry[], domain: DomainSpec): Map<string, Holding> {
  const out = new Map<string, Holding>();
  const changes = new Map<string, number>();
  for (const e of entries) if (e.action === domain.audit && e.entity_id) changes.set(e.entity_id, (changes.get(e.entity_id) ?? 0) + 1);
  for (const e of entries) {
    if (e.action !== domain.audit || !object(e.after)) continue;
    const a = e.after, person = a['person_id'], offices = ids(a['office_ids']);
    if (typeof person !== 'string' || !offices || out.has(person)) continue;
    let extra: string[] | null;
    if (domain.extra === 'events') extra = a['event_ids'] === null || a['event_ids'] === undefined ? null : ids(a['event_ids']) ?? null;
    else if (domain.extra === 'centres') extra = ids(a['receiving_centre_ids']) ?? [];
    else if (domain.extra === 'warehouses') extra = ids(a['warehouse_ids']) ?? [];
    else extra = [];
    const version = typeof a['version'] === 'number' ? a['version'] : e.entity_id ? changes.get(e.entity_id) ?? 1 : 1;
    out.set(person, { person_id: person, office_ids: offices, extra, version, at: e.at, by: e.actor_label });
  }
  return out;
}

/** Whether the person can open the function's queue at all (sub function plus View). */
export function hasFunction(p: Pick<Person, 'superAdmin' | 'tabs'>, domain: DomainSpec): boolean {
  if (p.superAdmin) return true;
  const t = p.tabs['sakuna'];
  return !!t && t.subs.includes(domain.slug) && (t.items[domain.item]?.includes('View') ?? false);
}

export interface AssignmentDraft { office_ids: string[]; extra: string[] | null }
export interface AssignmentChange { kind: 'office' | TargetKind | 'all-events'; id: string; give: boolean }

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

export interface Ref { id: string; name: string; office_id?: string }
export interface OfficeRefs { offices: Ref[]; events: Ref[]; centres: Ref[]; warehouses: Ref[]; missing: string[] }

export interface StaffRow {
  id: string; person_id: string; name: string; email: string | null; role: string; super_admin: boolean;
  disabled_at: string | null; person?: Pick<Person, 'superAdmin' | 'tabs'>;
}
export interface ReliefTarget {
  contract: 'S07-RELIEF-ACCESS-1';
  target: { user_id: string; person_id: string; profile_id: string; disabled: boolean };
  access: { id: string | null; version: number; office_ids: string[]; warehouse_ids: string[] };
  capabilities: { assign: { allowed: boolean; reasons: { code: string; detail: string }[] } };
}

/** The signed-in person's own assignment in one function: null = unrestricted (Super Admin). */
export interface OwnScope { offices: number | null; extra: number | null }

const PAGE = 500;
const MAX_PAGES = 20;

@Injectable({ providedIn: 'root' })
export class OfficeAccessApi {
  private readonly client = inject(ApiClient);

  /** Every staff member, with their access tree (to tell who has the function). */
  async staff(signal?: AbortSignal): Promise<StaffRow[]> {
    const out: StaffRow[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<{ items: StaffRow[]; next_cursor: string | null }>('/staff/users', { query: { include: 'access', limit: 50, cursor }, signal });
      out.push(...page.items);
      if (!page.next_cursor) return out;
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'OFFICE_ACCESS_LIMIT', 'Too many staff to list here');
  }

  /** Who holds what in one function, from the audit log. A partial read is an error, never a short list. */
  async holdings(domain: DomainSpec, signal?: AbortSignal): Promise<Map<string, Holding>> {
    const entries: AuditEntry[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<{ items: AuditEntry[]; next_cursor: string | null }>('/staff/audit-log', { query: { action: domain.audit, limit: PAGE, cursor }, signal });
      entries.push(...page.items);
      if (!page.next_cursor) return holdingsFromAudit(entries, domain);
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'OFFICE_ACCESS_LIMIT', 'The assignment history is too long to read here');
  }

  /** Relief's own read: the current row and the staff profile id the evacuation and relief writes take. */
  reliefTarget(personId: string, signal?: AbortSignal) {
    return this.client.get<ReliefTarget>('/staff/relief-access-targets/' + encodeURIComponent(personId), { signal });
  }

  /**
   * Saves one assignment. `profileId` is required for evacuation and relief (their routes take the staff profile id).
   * Returns the new version.
   */
  async save(domain: DomainSpec, personId: string, profileId: string | null, version: number, draft: AssignmentDraft): Promise<number> {
    const offices = [...new Set(draft.office_ids)].sort();
    const extra = draft.extra === null ? null : [...new Set(draft.extra)].sort();
    const by = (path: string) => path + encodeURIComponent(personId);
    const byProfile = (path: string) => {
      if (!profileId) throw new ApiError(0, 'PROFILE_REQUIRED', 'The staff profile could not be read');
      return path + encodeURIComponent(profileId);
    };
    let r: { version: number };
    switch (domain.key) {
      case 'command': r = await this.client.put(by('/staff/command-office-access/'), { expected_version: version, office_ids: offices, event_ids: extra }); break;
      case 'alert': r = await this.client.put(by('/staff/alert-office-access/'), { expected_version: version, office_ids: offices }); break;
      case 'damage': r = await this.client.put(by('/staff/damage-office-access/'), { expected_version: version, office_ids: offices }); break;
      case 'report': r = await this.client.put(by('/staff/report-office-access/'), { expected_version: version, office_ids: offices }); break;
      case 'evacuation': r = await this.client.put(byProfile('/staff/evacuation-office-access/'), { expected_version: version, office_ids: offices, receiving_centre_ids: extra ?? [] }); break;
      case 'relief': r = await this.client.put(byProfile('/staff/relief-access/'), { expected_version: version, office_ids: offices, warehouse_ids: extra ?? [] }); break;
    }
    return r.version;
  }

  /**
   * The offices, events, receiving centres and warehouses to choose from. Each list is read from a route that gives
   * the Super Admin everything; a list the account cannot read is named in `missing`, never filled with samples.
   */
  async references(signal?: AbortSignal): Promise<OfficeRefs> {
    const missing: string[] = [];
    const attempt = async <T>(what: string, run: () => Promise<T>, fallback: T): Promise<T> => {
      try { return await run(); } catch (e) { if (e instanceof ApiError && [401].includes(e.status)) throw e; missing.push(what); return fallback; }
    };
    const offices = await attempt('offices', () => this.offices(signal), [] as Ref[]);
    const events = await attempt('events', () => this.all<{ id: string; name: string }>('/staff/command-events', signal), [] as Ref[]);
    const centres = await attempt('receiving centres', async () => (await this.all<{ id: string; state?: { profile?: { name?: string } } }>('/staff/centre-profiles', signal)).map((c) => ({ id: c.id, name: c.state?.profile?.name ?? c.id })), [] as Ref[]);
    const warehouses = await attempt('warehouses', async () => (await this.client.get<{ inventory: { warehouses: { id: string; name: string; office_id: string }[] } }>('/staff/relief-context', { signal })).inventory.warehouses.map((w) => ({ id: w.id, name: w.name, office_id: w.office_id })), [] as Ref[]);
    return { offices: sortRefs(offices), events: sortRefs(events), centres: sortRefs(centres), warehouses: sortRefs(warehouses), missing };
  }

  /** The signed-in person's own assignment in one function, from that function's context route. */
  async ownScope(domain: DomainSpec, signal?: AbortSignal): Promise<OwnScope> {
    const n = (v: unknown) => (Array.isArray(v) ? v.length : null);
    switch (domain.key) {
      case 'command': { const c = await this.client.get<{ offices: Ref[]; event_ids: string[] | null }>('/staff/command-context', { signal }); return { offices: c.offices.length, extra: n(c.event_ids) }; }
      case 'alert': return { offices: (await this.client.get<{ offices: Ref[] }>('/staff/alert-context', { signal })).offices.length, extra: null };
      case 'damage': return { offices: (await this.client.get<{ office_ids: string[] }>('/staff/damage-context', { signal })).office_ids.length, extra: null };
      case 'report': return { offices: (await this.client.get<{ offices: Ref[] }>('/staff/disaster-report-context', { signal })).offices.length, extra: null };
      case 'evacuation': { const c = await this.client.get<{ office_ids: string[] | null; receiving_centre_ids: string[] | null }>('/staff/evacuation-context', { signal }); return { offices: n(c.office_ids), extra: n(c.receiving_centre_ids) }; }
      case 'relief': { const c = await this.client.get<{ office_ids: string[] | null; warehouse_ids: string[] | null }>('/staff/relief-context', { signal }); return { offices: n(c.office_ids), extra: n(c.warehouse_ids) }; }
    }
  }

  /** Office labels from the first context route the account may read (they all list every office for the Super Admin). */
  private async offices(signal?: AbortSignal): Promise<Ref[]> {
    const reads: (() => Promise<Ref[]>)[] = [
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/command-context', { signal })).offices,
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/alert-context', { signal })).offices,
      async () => (await this.client.get<{ offices: Ref[] }>('/staff/disaster-report-context', { signal })).offices,
      () => this.all<Ref>('/staff/evacuation-offices', signal),
    ];
    let last: unknown;
    for (const read of reads) {
      try { return (await read()).map((o) => ({ id: o.id, name: o.name })); } catch (e) { if (e instanceof ApiError && e.status === 401) throw e; last = e; }
    }
    throw last;
  }

  private async all<T>(path: string, signal?: AbortSignal): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<{ items: T[]; next_cursor: string | null }>(path, { query: { limit: 50, cursor }, signal });
      out.push(...page.items);
      if (!page.next_cursor) return out;
      cursor = page.next_cursor;
    }
    return out;
  }
}

const sortRefs = (refs: Ref[]) => [...refs].sort((a, b) => a.name.localeCompare(b.name));
