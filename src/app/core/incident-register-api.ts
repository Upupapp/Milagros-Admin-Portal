import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { toneOf } from './ui';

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

/**
 * Command phase wording: the words Command & response already shows (`command-overview.ts`). These are not mobile
 * status labels; final wording is Q-05, so nothing new is introduced here.
 */
export const PHASE_LABELS: Record<string, string> = {
  received: 'Received',
  validated: 'Validated',
  dispatched: 'Dispatched',
  responding: 'Responding',
  closure_review: 'Closure review',
  closed: 'Closed',
  legacy_closed: 'Closed before this system',
};
/** Legacy statuses keep the Incident reports page's existing words. */
export const LEGACY_STATUSES = ['New', 'Acknowledged', 'Closed'] as const;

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
export function statusLabel(x: Pick<RegisterItem, 'kind' | 'phase' | 'legacy_status'>): string {
  if (x.kind === 'command') return x.phase ? (PHASE_LABELS[x.phase] ?? x.phase) : 'Not recorded';
  return x.legacy_status ?? 'Not recorded';
}
/**
 * UI review FE-03 (3 Dec 2026): a phase or older-app status takes the portal's one tone for its words (`toneOf`), so
 * Closed is slate here as on the legend and the Dashboard: Received slate, Validated gold, Dispatched and Responding
 * blue, Closure review gold, Closed slate.
 */
export function statusTone(x: Pick<RegisterItem, 'kind' | 'phase' | 'legacy_status'>): string {
  if (x.kind === 'command') return phaseTone(x.phase);
  return x.legacy_status ? toneOf(x.legacy_status) : 'slate';
}
/** One incident phase's tone ("closure_review" → gold); an older case closed before this system reads as Closed. */
export function phaseTone(phase: string | null | undefined): string {
  if (!phase) return 'slate';
  return toneOf(PHASE_LABELS[phase === 'legacy_closed' ? 'closed' : phase] ?? phase);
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
    READINESS_CENTRE_UNASSIGNED: 'no centre is assigned to you for readiness',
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
