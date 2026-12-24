import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { num } from './money';
import { PHASE_LABELS, incidentState, noTeamOutcome, phaseTone, residentView } from './status';

/**
 * Sakuna v2 §2: the Incident reports register (`GET /staff/incident-register`, API-CONTRACT §1). One read-only list
 * of resident app reports, staff-entered command cases and older-app (legacy) reports, each store under its own
 * permission and scope. Opening a record and every action use the existing command and legacy endpoints.
 */

/** One data source's state. `denied` and `unavailable` are never shown as zero. */
export interface RegisterSource<T> {
  status: 'available' | 'partial' | 'denied' | 'unavailable';
  reasons: string[];
  complete: boolean;
  checked_at: string;
  data: T | null;
}

export type RegisterChannel = 'resident_app' | 'staff_intake' | 'legacy_resident' | 'legacy_adopted' | 'imported';

export interface RegisterItem {
  kind: 'command' | 'legacy';
  id: string;
  ref: string;
  title: string;
  type: string;
  barangay_id: string | null;
  barangay: string;
  location: { description: string; lat: number | null; lng: number | null; mode: string | null } | null;
  reported_urgency: string | null;
  reviewed_severity: string | null;
  phase: string | null;
  /** The review's decision ("duplicate", "not_actionable"), once the server sends it with the row; an older one leaves it out. */
  decision?: string | null;
  legacy_status: string | null;
  resolution: string | null;
  source: { channel: RegisterChannel; staff_channel: string | null };
  reporter_name: string | null;
  evidence_count: number;
  event_id: string | null;
  received_at: string;
  adopted_at: string | null;
  updated_at: string;
  version: number;
  open: { route: string } | null;
}

/** How many rows a store matched; `excluded_by_filter` when a filter rules the whole store out (e.g. a phase rules out older-app rows). */
export interface StoreMatch {
  matched: number;
  excluded_by_filter?: boolean;
}

export interface RegisterPage {
  items: RegisterItem[];
  next_cursor: string | null;
  /** v1.1: the range applied. With no dates the server uses the last 90 Manila days and says so (`defaulted`). */
  range?: { from: string | null; to: string | null; defaulted: boolean };
  sources: { command: RegisterSource<StoreMatch>; legacy: RegisterSource<StoreMatch> };
}

/**
 * Counts for the register's filters (`GET /staff/incident-register/summary`). `received_decided` (25 Dec 2026): the received
 * reports already reviewed as a duplicate or not actionable, which `by_phase.received` then leaves out; an older server
 * sends no such part and counts them with the others.
 */
export interface RegisterCounts {
  sources: {
    command: RegisterSource<{ by_phase: Record<string, number>; received_decided?: { duplicate: number; not_actionable: number } }>;
  };
}
/**
 * "5 received: 3 awaiting validation, 2 reviewed and ready to close." The Awaiting validation tile counts the first part and
 * its list shows them all, so the list says how they add up. '' when nothing is reviewed yet, or on an older server.
 */
export function receivedSplit(c: RegisterCounts | null | undefined): string {
  const d = c?.sources?.command?.data,
    done = d?.received_decided ? d.received_decided.duplicate + d.received_decided.not_actionable : 0;
  if (!d || !done) return '';
  const waiting = d.by_phase['received'] ?? 0;
  return `${num(waiting + done)} received: ${waiting ? num(waiting) : 'none'} awaiting validation, ${num(done)} reviewed and ready to close.`;
}

/** The filters the page, its summary and its exports share. Blank values are left out of the query. */
export interface RegisterFilters {
  from?: string;
  to?: string;
  source?: '' | 'resident' | 'staff' | 'legacy' | 'imported';
  phase?: string;
  legacy_status?: string;
  type?: string;
  barangay_id?: string;
  /** Sakuna step 6: a disaster's id, or `none` for reports not linked to a disaster (older-app reports never are). */
  event_id?: string;
  q?: string;
  /** Sakuna review (23 Dec 2026): leave out closed reports (the server's `open_only=true`). */
  open_only?: 'true';
}

/** A legacy report as `GET /staff/incidents/:idOrRef` returns it (StaffIncident). */
export interface LegacyIncident {
  id: string;
  ref: string;
  type_key: string;
  type: string;
  title: string;
  severity: string | null;
  barangay: string;
  sitio: string | null;
  description: string;
  lat: number | null;
  lng: number | null;
  photo_file_id: string | null;
  status: 'New' | 'Acknowledged' | 'Closed';
  office: string;
  submitted_at: string;
  updated_at: string;
  reporter_name: string;
  reporter_mobile: string | null;
  source: string;
  version: number;
  history: { status: string; by: string; at: string; remarks: string | null }[];
}

/** Report types (keys from the backend). Labels are the backend's own (`INCIDENT_TYPES`), plus the command-only two. */
export const INCIDENT_TYPE_LABELS: Record<string, string> = {
  sos: 'SOS',
  rescue: 'Rescue',
  flood: 'Flooding',
  fire: 'Fire',
  landslide: 'Landslide',
  medical: 'Medical emergency',
  road: 'Road accident',
  other: 'Other concern',
};
export const typeLabel = (key: string | null | undefined) => (key ? (INCIDENT_TYPE_LABELS[key] ?? key) : 'Not recorded');

/** Where a report came from, in plain words. Residents and staff are always told apart. */
export function sourceLabel(x: Pick<RegisterItem, 'source'>): string {
  const staff: Record<string, string> = {
    hotline: 'hotline',
    walk_in: 'walk-in',
    responder: 'responder',
    barangay: 'barangay',
    other: 'other',
  };
  switch (x.source.channel) {
    case 'resident_app':
      return 'Resident (app)';
    case 'staff_intake':
      return 'Staff' + (x.source.staff_channel ? ' · ' + (staff[x.source.staff_channel] ?? x.source.staff_channel) : '');
    case 'legacy_resident':
      return 'Resident (older app)';
    case 'legacy_adopted':
      return 'Older app report, adopted';
    case 'imported':
      return 'Imported';
    default:
      return 'Not recorded';
  }
}
/** Residents' reports read green-soft, staff entries slate, older-app reports gold: the tone is decoration only. */
export function sourceTone(x: Pick<RegisterItem, 'source'>): string {
  return x.source.channel === 'resident_app' ? 'brand-soft' : x.source.channel === 'staff_intake' ? 'slate' : 'gold';
}
/** Edge cases (25 Dec 2026): a received report already reviewed as a duplicate or not actionable: nothing is left to validate. */
export function reviewedNoTeam(x: Pick<RegisterItem, 'kind' | 'phase' | 'decision'>): boolean {
  return x.kind === 'command' && x.phase === 'received' && !!noTeamOutcome(x.decision);
}
export function statusLabel(x: Pick<RegisterItem, 'kind' | 'phase' | 'legacy_status' | 'decision'>): string {
  if (x.kind === 'command') return x.phase ? incidentState(x.phase, x.decision).label : 'Not recorded';
  return x.legacy_status ?? 'Not recorded';
}
/**
 * Improvements (14 Dec 2026): the status word the resident's app shows for a report sent from the app, so staff answering
 * "mine says Processing" find it under Responding. Null for staff-entered, imported and older-app rows, which no
 * resident follows in the app.
 */
export function residentStatus(x: Pick<RegisterItem, 'kind' | 'phase' | 'source' | 'decision'>): string | null {
  if (x.kind !== 'command' || x.source.channel !== 'resident_app' || !x.phase) return null;
  return residentView(x.phase, x.decision)?.status ?? null;
}
/**
 * The phase filter's choices, in the staff words only (owner, 16 Dec 2026: the "(app: …)" words made the dropdown hard
 * to read); the six phases, since Milagros has no reports closed before this system.
 */
export const PHASE_CHOICES: [string, string][] = Object.entries(PHASE_LABELS).filter(([k]) => k !== 'legacy_closed');
/** A row's tone: its phase, or its older-app status, in that phase's colour (`phaseTone`, core/status.ts). */
export function statusTone(x: Pick<RegisterItem, 'kind' | 'phase' | 'legacy_status' | 'decision'>): string {
  if (x.kind === 'command') return x.phase ? incidentState(x.phase, x.decision).tone : 'slate';
  return phaseTone(x.legacy_status);
}

/**
 * The in-app address of a row. A command row opens its case; a legacy row its own record page. The server's
 * `open.route` is used only when it is exactly one of those two addresses (never an outside link).
 */
export function recordRoute(x: Pick<RegisterItem, 'kind' | 'id' | 'ref' | 'open'>): string[] {
  const own = x.open?.route ?? '';
  const cmd = /^\/sakuna\/command-and-response\/incident\/([A-Za-z0-9-]+)$/.exec(own);
  if (x.kind === 'command') return ['/sakuna/command-and-response/incident', cmd ? cmd[1] : x.id];
  const leg = /^\/sakuna\/incident-reports\/([A-Za-z0-9-]+)$/.exec(own);
  return ['/sakuna/incident-reports', leg ? leg[1] : x.id];
}

/** Query parameters for the filters: blank values are left out. */
export function filterQuery(f: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  return out;
}

/** Plain words for the reason codes a source block can carry. */
export function sourceReason(code: string): string {
  const say: Record<string, string> = {
    NO_ACCESS: 'your access does not include it',
    OUT_OF_SCOPE: 'the chosen barangay is outside your access',
    REGISTER_LOCAL_LIMIT: 'too many matching reports; choose a shorter date range',
    ANALYTICS_LOCAL_LIMIT: 'too many matching records; choose a shorter date range',
    COMMAND_OFFICE_OUT_OF_SCOPE: 'your office assignment does not include it',
    COMMAND_OFFICE_UNASSIGNED: 'no office is assigned to you in Command & response; ask the person who manages Access control',
    ALERT_OFFICE_UNASSIGNED: 'no advisory office is assigned to you; ask the person who manages Access control',
    EVAC_OFFICE_UNASSIGNED: 'no evacuation office is assigned to you; ask the person who manages Access control',
    READINESS_CENTRE_UNASSIGNED: 'no center is assigned to you for readiness',
  };
  return say[code] ?? 'the server could not read it (' + code + ')';
}

@Injectable({ providedIn: 'root' })
export class IncidentRegisterApi {
  private readonly api = inject(ApiClient);

  list(filters: RegisterFilters, cursor: string | null, limit: number, signal?: AbortSignal) {
    return this.api.get<RegisterPage>('/staff/incident-register', {
      query: { ...filterQuery(filters), limit, cursor: cursor ?? undefined },
      signal,
    });
  }
  counts(filters: RegisterFilters, signal?: AbortSignal) {
    return this.api.get<RegisterCounts>('/staff/incident-register/summary', { query: filterQuery(filters), signal });
  }
  legacy(idOrRef: string, signal?: AbortSignal) {
    return this.api.get<LegacyIncident>('/staff/incidents/' + encodeURIComponent(idOrRef), { signal });
  }
  legacyPhoto(id: string, signal?: AbortSignal) {
    return this.api.getBlob('/staff/incidents/' + encodeURIComponent(id) + '/photo', { signal });
  }
  /** Resident reporter's name and mobile for a call-back (v1.1). Refused with POLICY_PENDING while the LGU decides (Q-17). */
  reporter(caseId: string) {
    return this.api.get<{ name: string; mobile: string | null }>('/staff/command-incidents/' + encodeURIComponent(caseId) + '/reporter');
  }
  transition(id: string, body: { to: 'Acknowledged' | 'Closed'; remarks?: string; version: number }) {
    return this.api.post<LegacyIncident>('/staff/incidents/' + encodeURIComponent(id) + '/transition', body);
  }
}

/** The 27 barangays with their server ids (`GET /barangays`, public), read once per session for the filters. */
@Injectable({ providedIn: 'root' })
export class BarangayIds {
  private readonly api = inject(ApiClient);
  private cache: Promise<Map<string, string>> | null = null;
  /** Name → id. A failed read is not kept, so the next call tries again. */
  byName(): Promise<Map<string, string>> {
    this.cache ??= this.api
      .get<{ items: { id: string; name: string }[] }>('/barangays', { anonymous: true })
      .then((r) => new Map(r.items.map((b) => [b.name, b.id])))
      .catch((e) => {
        this.cache = null;
        throw e;
      });
    return this.cache;
  }
}
