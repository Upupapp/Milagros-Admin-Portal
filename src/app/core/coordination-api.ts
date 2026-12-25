import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
export type CoordinationGroup = 'MDRRMO' | 'Responder' | 'PNP' | 'BFP' | 'Hospital' | 'Agency';
export interface CoordinationData {
  name: string;
  organization: string;
  group: CoordinationGroup;
  office_id: string;
  barangay_ids: string[];
  event_ids: string[];
  centre_ids: string[];
  phone: string | null;
  website: string | null;
  visibility: 'internal' | 'public';
  public_location: string | null;
  private_location: string;
  public_source_label: string;
  source_evidence: string;
  source_checked_at: string;
  source_expires_at: string;
  fallback: string;
  private_note: string;
}
export interface CoordinationVerification {
  id: string;
  content_revision: number;
  verified_by: string | null;
  recorded_at: string;
  checked_at: string;
  expires_at: string;
  evidence: string;
}
export interface CoordinationPublication {
  content_revision: number;
  verification_id: string;
  published_by: string | null;
  at: string;
}
export interface CoordinationAvailability {
  value: 'unknown' | 'reported_available' | 'reported_unavailable';
  source_evidence: string;
  checked_at: string | null;
  expires_at: string | null;
}
export interface CoordinationState {
  data: CoordinationData;
  content_revision: number;
  verification: CoordinationVerification | null;
  publication: CoordinationPublication | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  availability: CoordinationAvailability;
  /** BE-03: the position residents see (1 first); absent or null = after the ordered ones. */ order?: number | null;
}
export interface CoordinationContact {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  state: CoordinationState;
  verification_current: boolean;
  publication_current: boolean;
  server_time: string;
}
export interface CoordinationReceipt {
  entity_id: string;
  version: number;
  content_revision: number;
  command_uuid: string;
  recorded_at: string;
}
export interface CoordinationKey {
  client_uuid: string;
  expected_version: number;
}
export interface CoordinationScope {
  lgu: boolean;
  office_ids: string[];
  barangay_ids: string[];
  event_ids: string[];
  centre_ids: string[];
}
export interface CoordinationAssignment {
  person_id: string;
  version: number;
  scope: CoordinationScope | null;
}
export interface CoordinationContext {
  person_id: string;
  super_admin: boolean;
  scope: CoordinationScope | null;
  actions: string[];
  centre_authority: 'unavailable';
  /**
   * The offices and disaster events this person may give a contact, by name (backend 9cf1879, 15 Dec 2026). Missing
   * from a server older than that: the pages then name what they can from other lists.
   */
  choices?: { offices: CoordinationChoice[]; events: CoordinationChoice[] };
  server_time: string;
}
export interface CoordinationChoice {
  id: string;
  name: string;
}
export interface CoordinationPage<T> {
  items: T[];
  next_cursor: string | null;
}
/**
 * FE-40: the server lists and writes contacts only inside a directory scope (DIRECTORY_OBJECT_SCOPE); without one the person sees no
 * contact. Owner, 21 Nov 2026: the backend gives every MDRRMO role holder (head and staff) a whole-LGU scope with the role; anyone
 * else still needs a Super Admin to assign one under Access control › Permissions.
 */
export const noDirectoryScope = (c: CoordinationContext | null) =>
  !!c &&
  !c.super_admin &&
  (!c.scope ||
    (!c.scope.lgu &&
      !c.scope.office_ids.length &&
      !c.scope.barangay_ids.length &&
      !c.scope.event_ids.length &&
      !c.scope.centre_ids.length));
/**
 * Live Flow 4 (14 Dec 2026): a contact outside the person's directory access was a dead end. The not-here card now says what they
 * can see, from their own scope only, so it names nothing outside it. Barangays by name; offices are counted, as no list of office
 * names is open to this page. Empty when there is no scope to describe (Super Admin, or none assigned: NO_DIRECTORY_SCOPE says that).
 */
export function directoryScopeLine(
  c: CoordinationContext | null,
  barangays: ReadonlyMap<string, string>,
  names: ReadonlyMap<string, string> = new Map(),
): string {
  const s = c?.scope;
  if (!c || c.super_admin || !s) return '';
  const list = scopeWords(s, barangays, names);
  return list ? `You can see contacts for: ${list}.` : '';
}
/**
 * A directory access in words: "the whole LGU", "Barangay Tawad and the MDRRMO office". Offices and events are named
 * when `names` has them (office and event IDs → names), else counted. Empty when nothing is assigned.
 */
export function scopeWords(s: CoordinationScope, barangays: ReadonlyMap<string, string>, names: ReadonlyMap<string, string> = new Map()) {
  const named = (ids: string[], one: string, many: string, prefix = '') =>
    ids.every((id) => names.has(id))
      ? ids.map((id) => prefix + names.get(id)!)
      : ids.length
        ? [`${ids.length} ${ids.length === 1 ? one : many}`]
        : [];
  const parts = [
    ...(s.lgu ? ['the whole LGU'] : []),
    ...s.barangay_ids.map((id) => `Barangay ${barangays.get(id) ?? id}`),
    ...named(s.office_ids, 'office', 'offices'),
    ...named(s.event_ids, 'event', 'events'),
    ...(s.centre_ids.length ? [`${s.centre_ids.length} centre${s.centre_ids.length === 1 ? '' : 's'}`] : []),
  ];
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
export const NO_DIRECTORY_SCOPE =
  'You have no contacts area yet, so no contact is listed here and you cannot add one. A Super Admin sets it on your page in Access control › Admin users.';
/** An office or disaster without a known name reads as a short ID, never a blank option. */
export const choiceLabel = (o: CoordinationChoice) => o.name || 'ID ' + o.id.slice(0, 8);
/** How many of the contacts are marked for each disaster ("Also for a disaster" on the contact page). */
export function disasterCounts(contacts: readonly { state: { data: { event_ids?: string[] } } }[]) {
  const counts = new Map<string, number>();
  for (const c of contacts) for (const id of new Set(c.state.data.event_ids ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
/**
 * The disasters a contact list can be narrowed to (test matrix E6.1, FI-55): the list "Also for a disaster" offers on the
 * contact page (the person's assigned disasters, else every one the context names), plus `extra` (those a listed contact is
 * marked for, and the one chosen), so none of them is missing. Sorted by name.
 */
export function disasterChoices(
  context: CoordinationContext | null,
  events: readonly CoordinationChoice[],
  extra: readonly string[],
  names: ReadonlyMap<string, string> = new Map(events.map((e) => [e.id, e.name])),
): CoordinationChoice[] {
  const assigned = context?.scope?.event_ids ?? [];
  const list = assigned.length && !context?.super_admin ? assigned.map((id) => ({ id, name: names.get(id) ?? '' })) : [...events];
  const more = [...new Set(extra)].filter((id) => !list.some((o) => o.id === id)).map((id) => ({ id, name: names.get(id) ?? '' }));
  return [...list, ...more].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
}
/** A list narrowed to a disaster no listed contact is marked for: how to mark one, and what that does (WA1, 25 Dec 2026). */
export const notMarkedForDisaster = (name: string) =>
  `No contact here is marked for ${name}. To mark one, choose All disasters, open the contact and tick ${name} under “Also for a disaster”. ` +
  'Saving that takes the contact out of the residents’ app until it is verified and put in again.';
/**
 * WA1 (25 Dec 2026): a checked contact meant for residents that is not in their app, so whoever can put contacts in the app
 * is asked to. Saving a change or checking a number again takes it out, and nobody was told: a hotline stayed out of the app
 * for the rest of the typhoon. Not one that was taken out on purpose: then the last thing done to it is not its check (or a
 * test call after it), and no list asks for it again. Nor one whose line was reported not working.
 */
export function waitsForApp(c: CoordinationContact, at = Date.now()): boolean {
  const { verification: v, availability: line, data, revoked_at } = c.state;
  if (!v || !c.verification_current || c.publication_current || revoked_at || data.visibility !== 'public') return false;
  if (line?.value === 'reported_unavailable' && Date.parse(line.expires_at ?? '') > at) return false;
  const last = Date.parse(c.updated_at),
    near = (when: string | null | undefined, ms: number) => Math.abs(last - Date.parse(when ?? '')) <= ms;
  // The server stamps the check and the record in one go; a test call is dated a minute back by the page that sends it.
  return near(v.recorded_at, 10_000) || near(line?.checked_at, 5 * 60_000);
}
export interface CoordinationQuery {
  limit?: number;
  cursor?: string;
  search?: string;
  group?: CoordinationGroup;
}
export interface CoordinationHistory {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  contact_id: string;
  action: string;
  actor_user_id: string | null;
  recorded_at: string;
  reason: string | null;
  snapshot: CoordinationContact;
}
export interface CoordinationAudit {
  id: string;
  at: string;
  actor_user_id: string | null;
  acting_person_id: string | null;
  /** Who acted, by their staff display name (owner, 8 Dec 2026); null or absent when the server has none. */
  actor_name?: string | null;
  /** The role they held when they acted; null on entries recorded before the server kept it. */
  actor_role?: string | null;
  action: string;
  revision: unknown;
}
export interface CoordinationCatalogue {
  tabs: { key: string; subs: { label: string; slug: string }[]; actions: string[] }[];
  bindings: { domain: string; item: string; context: string; centre_authority: 'unavailable' }[];
  role_engine: 'existing_roles_and_grants';
  server_time: string;
}
// Deliberate public allowlist: private verifier/evidence/source and object IDs have no fields here.
export interface PublicCoordinationContact {
  id: string;
  version: number;
  content_revision: number;
  name: string;
  organization: string;
  group: CoordinationGroup;
  jurisdiction: string[];
  phone: string | null;
  website: string | null;
  public_location: string | null;
  public_source_label: string;
  verification_statement: 'Channel verification recorded by authorized staff';
  checked_at: string;
  verification_expires_at: string;
  fallback: string;
  availability: 'unknown' | 'reported_available' | 'reported_unavailable';
  availability_checked_at: string | null;
  availability_expires_at: string | null;
  server_time: string;
  valid_until: string;
  dial_requires_fresh_detail: true;
}
export interface PublicCoordinationPage extends CoordinationPage<PublicCoordinationContact> {
  availability: 'available' | 'unavailable';
  server_time: string;
  valid_until: string;
}
export const emptyCoordinationData = (): CoordinationData => ({
  name: '',
  organization: '',
  // No service yet: the person chooses it. Filled in as MDRRMO, any new contact became a number the app's Call MDRRMO button rings.
  group: '' as CoordinationGroup,
  office_id: '',
  barangay_ids: [],
  event_ids: [],
  centre_ids: [],
  phone: null,
  website: null,
  visibility: 'internal',
  public_location: null,
  private_location: '',
  public_source_label: '',
  source_evidence: '',
  source_checked_at: '',
  source_expires_at: '',
  fallback: '',
  private_note: '',
});
export const emptyCoordinationScope = (): CoordinationScope => ({
  lgu: false,
  office_ids: [],
  barangay_ids: [],
  event_ids: [],
  centre_ids: [],
});
/** Monotonic request elapsed time, never the device wall clock, consumes the server's <=30s lease. */
export function coordinationLeaseRemaining(
  contact: Pick<PublicCoordinationContact, 'server_time' | 'valid_until' | 'checked_at' | 'verification_expires_at'>,
  requestStarted: number,
  now: number,
): number {
  const server = Date.parse(contact.server_time),
    until = Date.parse(contact.valid_until),
    checked = Date.parse(contact.checked_at),
    expires = Date.parse(contact.verification_expires_at),
    elapsed = now - requestStarted;
  if (
    ![server, until, checked, expires, requestStarted, now, elapsed].every(Number.isFinite) ||
    elapsed < 0 ||
    checked > server ||
    server >= expires ||
    until <= server ||
    until - server > 30000 ||
    until > expires
  )
    return 0;
  return Math.max(0, until - server - elapsed);
}
@Injectable({ providedIn: 'root' })
export class CoordinationApi {
  private client = inject(ApiClient);
  private root = '/staff/coordination-contacts';
  context(signal?: AbortSignal) {
    return this.client.get<CoordinationContext>('/staff/coordination-context', { signal });
  }
  list(query: CoordinationQuery = {}, signal?: AbortSignal) {
    return this.client.get<CoordinationPage<CoordinationContact> & { server_time: string }>(this.root, { query: { ...query }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.client.get<CoordinationContact>(this.root + '/' + encodeURIComponent(id), { signal });
  }
  create(body: { client_uuid: string; data: CoordinationData }) {
    return this.client.post<CoordinationReceipt>(this.root, body);
  }
  edit(id: string, body: CoordinationKey & { data: CoordinationData }) {
    return this.client.patch<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id), body);
  }
  adopt(id: string, body: CoordinationKey & { data: CoordinationData }) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/adopt', body);
  }
  verify(id: string, body: CoordinationKey & { attested: true; checked_at: string; expires_at: string; evidence: string }) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/verify', body);
  }
  publish(id: string, body: CoordinationKey) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/publish', body);
  }
  suppress(id: string, action: 'withdraw' | 'revoke', body: CoordinationKey & { reason: string }) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/' + action, body);
  }
  /** BE-03: the position residents see, 1-999, or null to clear it; never touches verification or publication. */
  order(id: string, body: CoordinationKey & { order: number | null }) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/order', body);
  }
  availability(id: string, body: CoordinationKey & { availability: CoordinationAvailability }) {
    return this.client.post<CoordinationReceipt>(this.root + '/' + encodeURIComponent(id) + '/availability', body);
  }
  history(id: string, cursor?: string, signal?: AbortSignal, limit?: number) {
    return this.client.get<CoordinationPage<CoordinationHistory>>(this.root + '/' + encodeURIComponent(id) + '/history', {
      query: { cursor, limit },
      signal,
    });
  }
  audit(id: string, cursor?: string, signal?: AbortSignal, limit?: number) {
    return this.client.get<CoordinationPage<CoordinationAudit>>(this.root + '/' + encodeURIComponent(id) + '/audit', {
      query: { cursor, limit },
      signal,
    });
  }
  assignment(personId: string, signal?: AbortSignal) {
    return this.client.get<CoordinationAssignment>('/staff/coordination-access/' + encodeURIComponent(personId), { signal });
  }
  assign(personId: string, body: CoordinationScope & { expected_version: number }) {
    return this.client.put<CoordinationAssignment>('/staff/coordination-access/' + encodeURIComponent(personId), body);
  }
  /** The public barangay list, for barangay names in place of ids on the contact. */
  barangays(signal?: AbortSignal) {
    return this.client.get<{ items: { id: string; name: string }[] }>('/barangays', { anonymous: true, signal });
  }
  catalogue(signal?: AbortSignal) {
    return this.client.get<CoordinationCatalogue>('/staff/operational-access-catalogue', { signal });
  }
  // Public preview is an explicit guest read: no bearer, staff view-as or refresh-session side effect.
  publicList(query: CoordinationQuery = {}, signal?: AbortSignal) {
    return this.client.get<PublicCoordinationPage>('/coordination-contacts', { query: { ...query }, anonymous: true, signal });
  }
  publicDetail(id: string, signal?: AbortSignal) {
    return this.client.get<PublicCoordinationContact>('/coordination-contacts/' + encodeURIComponent(id), { anonymous: true, signal });
  }
}
