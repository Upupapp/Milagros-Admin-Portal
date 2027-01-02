import { Injectable, computed, inject, signal } from '@angular/core';
import { AccessService, Person, can, canOpenSub } from './access';
import { EXERCISE_COMMUNITIES, AffectedCommunity, alertPermission } from './alert-review';
import {
  AlertCandidate,
  AlertCommunity,
  AlertCommunityData,
  AlertContext,
  AlertKey,
  AlertMember,
  AlertMembership,
  AlertPage,
  AlertProvenance,
  AlertsApi,
} from './alerts-api';
import { ApiError, FieldLabels } from './api-client';
import { BARANGAYS } from './barangays';
import { load, save } from './persist';
import { ResidentStore } from './resident-store';
import { nameHas, textHas } from './text-match';

/**
 * FE-24 (owner, 18 Nov 2026): Sakuna › Advisories & alerts › Audiences. An audience is the backend's advisory
 * community (`/staff/alert-communities`) and its members are memberships (`/staff/alert-communities/:id/members/:userId`).
 * BE-21/FE-28 (owner, 18 Nov 2026, "Allow overlapping groups"): a resident can be in several audiences; adding or
 * removing them changes this audience only, and an advisory to several audiences reaches each resident once. Removing
 * one sets that membership inactive (nothing is deleted).
 * The page talks to an {@link AudienceSource}: the server's `AlertsApi` in API builds, {@link SampleAudiences} in the
 * sample-data build.
 */
export interface AudienceSource {
  context(signal?: AbortSignal): Promise<AlertContext>;
  communities(cursor?: string, signal?: AbortSignal): Promise<AlertPage<AlertCommunity>>;
  createCommunity(body: { client_uuid: string; data: AlertCommunityData }): Promise<AlertCommunity>;
  editCommunity(id: string, body: AlertKey & { data: AlertCommunityData }): Promise<AlertCommunity>;
  members(id: string, cursor?: string, signal?: AbortSignal): Promise<AlertPage<AlertMember> & { total: number }>;
  candidates(id: string, q: string, signal?: AbortSignal): Promise<{ items: AlertCandidate[] }>;
  setMember(
    communityId: string,
    userId: string,
    body: AlertKey & { provenance: AlertProvenance; active: boolean },
  ): Promise<AlertMembership>;
}

/** The visible labels of the audience forms, by the paths the server names in a `VALIDATION_FAILED`. */
export const AUDIENCE_LABELS: FieldLabels = {
  '/data/name': 'Name',
  '/data/barangay_id': 'Barangay',
  '/data/office_id': 'Office',
  '/data/provenance/source': 'Checked against',
  '/data/provenance/expires_at': 'Valid until',
  '/data/provenance/checked_at': 'Valid until',
  '/provenance/source': 'Checked against',
  '/provenance/expires_at': 'Valid until',
  '/q': 'Find a resident',
};

/**
 * Who may open the page: in API builds the server's "Manage advisory targeting" on Advisories & alerts (the action its
 * community and membership writes check); in the sample-data build, which has no such action, Publish on Advisories &
 * alerts, the same as the sample advisory composer.
 */
export function canManageAudiences(p: Person, mode: 'api' | 'local'): boolean {
  if (mode === 'local') return alertPermission(p, 'Publish');
  return (
    canOpenSub(p, 'sakuna', 'advisories-and-alerts') &&
    can(p, 'sakuna', 'Advisories & alerts', 'View') &&
    can(p, 'sakuna', 'Advisories & alerts', 'Manage advisory targeting')
  );
}

/**
 * The advisory composer's unsaved draft while its author steps out to Audiences ("Manage audiences"), so coming back
 * keeps what they wrote and shows the audiences as they are now. Kept in memory for this visit only.
 */
@Injectable({ providedIn: 'root' })
export class ComposeStash {
  private held: { key: string; draft: unknown; reason: string; typed: boolean; saved: unknown } | null = null;
  /**
   * `typed`: the author changed something, so leaving the composer after coming back still asks (N27).
   * `saved` (25 Dec 2026): the saved advisory the boxes were filled from, to tell on the way back that someone saved it since.
   */
  keep(key: string, draft: unknown, reason = '', typed = false, saved: unknown = null) {
    this.held = { key, draft: structuredClone(draft), reason, typed, saved: structuredClone(saved) };
  }
  /** The draft kept for this composer address, once; null otherwise. */
  take<T>(key: string): { draft: T; reason: string; typed: boolean; saved: T | null } | null {
    const h = this.held;
    this.held = null;
    return h && h.key === key ? { draft: h.draft as T, reason: h.reason, typed: h.typed, saved: h.saved as T | null } : null;
  }
  /** Edge matrix N27 (24 Dec 2026): the way back was not taken, so a later, fresh Compose starts empty. */
  drop() {
    this.held = null;
  }
}

const SAMPLE_OFFICE = { id: 'sample-mdrrmo', name: 'MDRRMO (sample)' };
const KEY = 'advisory-audiences';
interface SampleMember {
  id: string;
  user_id: string;
  community_id: string;
  version: number;
  active: boolean;
  checked_at: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}
interface SampleState {
  communities: AlertCommunity[];
  members: SampleMember[];
}
const SEEDED = '2026-11-01T00:00:00.000Z';
function seed(): SampleState {
  return {
    communities: EXERCISE_COMMUNITIES.map((c) => ({
      id: c.id,
      version: 1,
      created_at: SEEDED,
      updated_at: SEEDED,
      office_id: SAMPLE_OFFICE.id,
      barangay_id: c.barangay,
      name: c.name,
      provenance: { source: 'Sample: barangay household list', checked_at: SEEDED, expires_at: '2027-05-01T00:00:00.000Z' },
      active: true,
    })),
    members: [],
  };
}
const invalid = (path: string, message: string) => new ApiError(400, 'VALIDATION_FAILED', message, [{ path, message }]);
const DAY = 86400000;

/**
 * Audiences in the sample-data build: the three exercise communities the sample composer already offers, plus any
 * made here, and memberships of the sample residents (`ResidentStore`). Saved in this browser (`persist.ts`), with the
 * server's rules: scope by barangay, one membership per audience and resident (a resident may be in several audiences),
 * members from the audience's barangay, and a check that is current and at most a year long. Memberships saved here
 * before FE-28 (one per resident) are already in this shape.
 */
@Injectable({ providedIn: 'root' })
export class SampleAudiences implements AudienceSource {
  private readonly access = inject(AccessService);
  private readonly residents = inject(ResidentStore);
  private readonly state = signal<SampleState>(load<SampleState>(KEY, seed()));

  /** Every audience as the sample advisory composer names them (archived ones included, for older advisories). */
  readonly affected = computed<(AffectedCommunity & { active: boolean })[]>(() =>
    this.state().communities.map((c) => ({ id: c.id, barangay: c.barangay_id, name: c.name, active: c.active })),
  );

  private set(next: SampleState) {
    this.state.set(next);
    save(KEY, next);
  }
  private inScope(barangay: string) {
    const p = this.access.current();
    return p.superAdmin || p.scope === 'lgu' || p.scope.includes(barangay);
  }
  private allowed() {
    if (!canManageAudiences(this.access.current(), 'local'))
      throw new ApiError(403, 'MISSING_ACTION', 'Managing audiences needs Publish on Advisories & alerts.');
  }
  private community(id: string) {
    const c = this.state().communities.find((x) => x.id === id);
    if (!c) throw new ApiError(404, 'NOT_FOUND', 'That audience is not here.');
    if (!this.inScope(c.barangay_id)) throw new ApiError(403, 'OUT_OF_SCOPE', 'That audience is in a barangay outside your scope.');
    return c;
  }
  private check(p: AlertProvenance) {
    if (!p.source.trim()) throw invalid('/data/provenance/source', 'Targeting source is required');
    const now = Date.now(),
      from = Date.parse(p.checked_at),
      to = Date.parse(p.expires_at);
    if (!(from <= now + 60000 && to > now && to > from && to - from <= 366 * DAY))
      throw new ApiError(400, 'INVALID_TARGETING_TIME', 'Valid until must be in the future and within a year of the check.');
  }

  async context(): Promise<AlertContext> {
    return {
      offices: [SAMPLE_OFFICE],
      barangays: BARANGAYS.filter((b) => this.inScope(b.name)).map((b) => ({ id: b.name, name: b.name })),
      provider: 'unavailable',
      server_time: new Date().toISOString(),
      notice: '',
    };
  }
  async communities(): Promise<AlertPage<AlertCommunity>> {
    const s = this.state();
    return {
      items: s.communities
        .filter((c) => this.inScope(c.barangay_id))
        .map((c) => ({ ...c, member_count: s.members.filter((m) => m.community_id === c.id && m.active).length })),
      next_cursor: null,
    };
  }
  async createCommunity(body: { client_uuid: string; data: AlertCommunityData }): Promise<AlertCommunity> {
    this.allowed();
    const d = body.data;
    if (!d.name.trim()) throw invalid('/data/name', 'Community name is required');
    if (!BARANGAYS.some((b) => b.name === d.barangay_id)) throw invalid('/data/barangay_id', 'Choose a barangay');
    if (!this.inScope(d.barangay_id)) throw new ApiError(403, 'OUT_OF_SCOPE', 'That barangay is outside your scope.');
    this.check(d.provenance);
    const at = new Date().toISOString();
    const c: AlertCommunity = {
      ...structuredClone(d),
      name: d.name.trim(),
      id: 'sample-' + body.client_uuid,
      version: 1,
      created_at: at,
      updated_at: at,
    };
    this.set({ ...this.state(), communities: [...this.state().communities, c] });
    return c;
  }
  async editCommunity(id: string, body: AlertKey & { data: AlertCommunityData }): Promise<AlertCommunity> {
    this.allowed();
    const c = this.community(id);
    if (c.version !== body.expected_version) throw new ApiError(409, 'VERSION_CONFLICT', 'Someone changed this audience. Reload it.');
    if (!body.data.name.trim()) throw invalid('/data/name', 'Community name is required');
    this.check(body.data.provenance);
    const next: AlertCommunity = {
      ...c,
      name: body.data.name.trim(),
      provenance: structuredClone(body.data.provenance),
      active: body.data.active,
      version: c.version + 1,
      updated_at: new Date().toISOString(),
    };
    this.set({ ...this.state(), communities: this.state().communities.map((x) => (x.id === id ? next : x)) });
    return next;
  }
  async members(id: string): Promise<AlertPage<AlertMember> & { total: number }> {
    const c = this.community(id);
    const people = new Map(this.residents.everyone().map((r) => [r.id, r]));
    const now = Date.now();
    const items = this.state()
      .members.filter((m) => m.community_id === c.id && m.active)
      .map((m): AlertMember => {
        const r = people.get(m.user_id);
        return {
          user_id: m.user_id,
          membership_id: m.id,
          version: m.version,
          display_name: r?.name ?? 'Account no longer registered',
          purok: r?.purok || null,
          resident_no: m.user_id,
          current:
            !!r &&
            !r.blocked &&
            r.barangay === c.barangay_id &&
            c.active &&
            Date.parse(m.expires_at) > now &&
            Date.parse(c.provenance.expires_at) > now,
          checked_at: m.checked_at,
          expires_at: m.expires_at,
        };
      });
    return { items, next_cursor: null, total: items.length };
  }
  async candidates(id: string, q: string): Promise<{ items: AlertCandidate[] }> {
    const c = this.community(id);
    const needle = q.trim().toLowerCase().replace(/\s+/g, ' ');
    if (needle.length < 2) throw invalid('/q', 'Type at least 2 letters of the name');
    const s = this.state();
    const items = this.residents
      .everyone()
      .filter((r) => r.barangay === c.barangay_id && !r.blocked && (nameHas(r.name, needle) || textHas(r.id, needle)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 20)
      .map((r): AlertCandidate => {
        const memberships = s.members
          .filter((x) => x.user_id === r.id)
          .map((m) => {
            const home = s.communities.find((x) => x.id === m.community_id);
            return {
              community_id: m.community_id,
              community_name: home && this.inScope(home.barangay_id) ? home.name : null,
              version: m.version,
              active: m.active,
            };
          });
        return {
          user_id: r.id,
          display_name: r.name,
          purok: r.purok || null,
          resident_no: r.id,
          account_status: r.status,
          membership: memberships.find((m) => m.community_id === c.id) ?? null,
          memberships,
        };
      });
    return { items };
  }
  async setMember(
    communityId: string,
    userId: string,
    body: AlertKey & { provenance: AlertProvenance; active: boolean },
  ): Promise<AlertMembership> {
    this.allowed();
    const c = this.community(communityId);
    const s = this.state();
    const old = s.members.find((m) => m.community_id === c.id && m.user_id === userId);
    if ((old?.version ?? 0) !== body.expected_version)
      throw new ApiError(409, 'VERSION_CONFLICT', "This resident's audience changed. Reload and try again.");
    if (!body.provenance.source.trim()) throw invalid('/provenance/source', 'Targeting source is required');
    this.check(body.provenance);
    const r = this.residents.everyone().find((x) => x.id === userId);
    if (!r || (body.active && (r.blocked || r.barangay !== c.barangay_id || !c.active)))
      throw new ApiError(400, 'INVALID_COMMUNITY_MEMBER', "Choose an active resident account in this community's barangay.");
    const at = new Date().toISOString();
    const next: SampleMember = {
      id: old?.id ?? 'sample-' + body.client_uuid,
      user_id: userId,
      community_id: c.id,
      version: (old?.version ?? 0) + 1,
      active: body.active,
      checked_at: body.provenance.checked_at,
      expires_at: body.provenance.expires_at,
      created_at: old?.created_at ?? at,
      updated_at: at,
    };
    this.set({ ...s, members: [...s.members.filter((m) => m !== old), next] });
    return {
      id: next.id,
      version: next.version,
      created_at: next.created_at,
      updated_at: next.updated_at,
      user_id: userId,
      community_id: c.id,
      provenance: { source: body.provenance.source, checked_at: next.checked_at, expires_at: next.expires_at },
      active: next.active,
      account_fingerprint: '',
    };
  }
}

/** The page's source: the server in API builds, the sample audiences otherwise. */
export function audienceSource(): AudienceSource {
  return inject(AccessService).mode === 'api' ? inject(AlertsApi) : inject(SampleAudiences);
}
