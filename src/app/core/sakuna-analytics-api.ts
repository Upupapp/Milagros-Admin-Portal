import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import { Person, canOpenSub } from './access';
import { RegisterSource, filterQuery } from './incident-register-api';
import { manilaDay } from './dates';
import { noTeamOutcome } from './status';

/**
 * Sakuna v2 §3 (API-CONTRACT §2): compact analytics from the server. Every block is one data source with its own
 * permission; a block that is denied or unavailable is shown as such, never as zero. Missing values are `null`.
 */
export interface Trend {
  bucket: 'day' | 'week' | 'month';
  points: { start: string; count: number }[];
}
export interface Timing {
  n: number;
  median_minutes: number | null;
  p90_minutes: number | null;
  basis: string;
}
export interface AnalyticsRange {
  from: string;
  to: string;
  basis?: string;
}
export interface NotAvailable {
  metric: string;
  reason?: string;
}

export interface IncidentAnalytics {
  contract: string;
  generated_at?: string;
  range: AnalyticsRange;
  command: RegisterSource<{
    total: number;
    by_phase: Record<string, number>;
    /** Received reports already reviewed as a duplicate or not actionable: not in `by_phase`. An older server leaves it out. */
    received_decided?: { duplicate: number; not_actionable: number };
    by_type: Record<string, number>;
    by_barangay: { barangay_id?: string; barangay: string; count: number }[];
    by_source: Record<string, number>;
    by_staff_channel?: Record<string, number>;
    by_reported_urgency?: Record<string, number>;
    by_reviewed_severity?: Record<string, number>;
    resolution?: Record<string, number>;
    trend: Trend;
    timings: Record<string, Timing | number>;
    step_timings?: StepTiming[];
    /** v0.7: command events with an active case in scope (events store no active state of their own). */
    active_events?: { event_id: string; name: string; started_on: string; active_cases: number }[];
    /** v0.8: command cases active now in scope (point in time; the date range does not apply). Null past the bound. */
    active_now?: number | null;
    active_now_reason?: string | null;
    step_timings_min_n?: number;
    excluded_by_filter?: boolean;
  }>;
  legacy: RegisterSource<{
    total: number;
    by_status: Record<string, number>;
    by_type: Record<string, number>;
    by_barangay: { barangay_id?: string; barangay: string; count: number }[];
    trend: Trend;
    timings: Record<string, Timing | number>;
    /** v0.8: older-app reports New or Acknowledged now (point in time). */
    open_now?: number;
    excluded_by_filter?: boolean;
  }>;
  not_available: NotAvailable[];
  /** 30 Nov 2026: command cases active now (received to closure review), newest first, at most 200; null when command is not readable. */
  active?: ActiveIncidents | null;
}

export interface CentreAnalytics {
  contract: string;
  range?: AnalyticsRange;
  /** Older centre list (Evacuation centres sub); occupancy is hand-typed, never admissions. */
  listing: RegisterSource<{
    total: number;
    sample: number;
    by_reported_status: Record<string, number>;
    manual_occupancy: {
      label: string;
      items: { centre_id: string; name: string; capacity: number; reported_occupancy: number; is_sample: boolean }[];
    };
  }>;
  /** Managed centre profiles as reported (Centre profiles View). */
  profiles: RegisterSource<{
    total: number;
    sample_origin?: number;
    by_reported_status: Record<string, number>;
    reported_capacity: { label: string; people: number | null; unknown_centres: number };
    excluded_synthetic?: number;
  }>;
  /** People recorded present, in the caller's evacuation scope (Evacuee monitoring + office). */
  roster: RegisterSource<{
    scope: string;
    present_people: number;
    by_centre: { centre_id: string; name: string; present_people: number; present_families: number }[];
  }>;
  /** Approved readiness and counters (Centre readiness). */
  managed: RegisterSource<{
    /** `lgu_wide`: every managed centre (Super Admin or a whole-LGU scope); `assigned`: the caller's assigned centres. */
    basis?: 'assigned' | 'lgu_wide';
    assigned_centres: number;
    evaluated_centres: number;
    reported_open_centres: number;
    current_approved_centres: number;
    unknown_centres: number;
    present_people: number | null;
    present_families?: number | null;
    reserved_people: number | null;
    approved_capacity_people: number | null;
    capacity_residual_people: number | null;
    by_centre: {
      centre_id: string;
      name: string;
      barangay?: string;
      approved?: boolean;
      present: number | null;
      reserved: number | null;
      capacity: number | null;
      residual: number | null;
      /** Families present, as the server sends it; `families_present` is the older name. */
      present_families?: number | null;
      families_present?: number | null;
    }[];
    excluded: { centre_id: string; label: string; reasons: string[] }[];
  }>;
  flows: RegisterSource<{
    bucket: 'day' | 'week' | 'month';
    basis: string;
    points: {
      start: string;
      arrived_people: number;
      checked_out_people: number;
      transfer_departed_people: number;
      transfer_received_people: number;
    }[];
    totals?: { arrived_people: number; checked_out_people: number; transfer_departed_people: number; transfer_received_people: number };
  }>;
  not_available: NotAvailable[];
  /** 30 Nov 2026 (null when their source block is not readable). */
  open_centres?: number | null;
  families_sheltered?: number | null;
  support_needs?: SupportNeeds | null;
  support_needs_reason?: SupportNeedsReason;
}

export interface AdvisoryAnalytics {
  contract: string;
  range: AnalyticsRange;
  managed: RegisterSource<{
    created_in_range: number;
    by_state: Record<string, number>;
    by_level: Record<string, number>;
    by_audience: Record<string, number>;
    in_effect_now: number;
    in_effect_by_level?: Record<string, number>;
    published_in_range?: number;
    expired_published: number;
    published_trend: Trend;
  }>;
  legacy: RegisterSource<{
    created_in_range: number;
    by_status: Record<string, number>;
    by_level: Record<string, number>;
    in_effect_now: number;
    in_effect_by_level?: Record<string, number>;
    published_in_range?: number;
    notices_addressed: number;
    published_trend: Trend;
  }>;
  not_available: NotAvailable[];
  /** 30 Nov 2026: advisories in effect now, newest first, at most 20 (advisories carry no disaster link yet: event_id is null). */
  in_effect_items?: AdvisoryInEffect[] | null;
}

export interface AnalyticsFilters {
  from?: string;
  to?: string;
  barangay_id?: string;
  type?: string;
  source?: string;
  event_id?: string;
  office_id?: string;
  level?: string;
}

@Injectable({ providedIn: 'root' })
export class SakunaAnalyticsApi {
  private readonly api = inject(ApiClient);
  incidents(f: AnalyticsFilters, signal?: AbortSignal) {
    return this.api.get<IncidentAnalytics>('/staff/sakuna-analytics/incidents', { query: filterQuery(f), signal });
  }
  centres(f: AnalyticsFilters, signal?: AbortSignal) {
    return this.api.get<CentreAnalytics>('/staff/sakuna-analytics/evacuation-centres', { query: filterQuery(f), signal });
  }
  advisories(f: AnalyticsFilters, signal?: AbortSignal) {
    return this.api.get<AdvisoryAnalytics>('/staff/sakuna-analytics/advisories', { query: filterQuery(f), signal });
  }
}

/**
 * The Sakuna sub functions each figures route answers for (the server's own gate: 403 NO_ACCESS without one of them).
 * With none of them a page doesn't ask (QA-04 L1, live run H2.TGT.4); its figures read as not in the person's access.
 */
const FIGURES_FOR = {
  incidents: ['incident-reports', 'command-and-response'],
  centres: ['evacuation-centres', 'centre-profiles', 'centre-readiness', 'evacuee-monitoring'],
  advisories: ['advisories-and-alerts'],
  summary: ['damage-and-needs', 'relief-and-logistics', 'barangay-preparedness', 'reports-and-executive'],
  relief: ['relief-and-logistics'],
} as const;
export function askFigures<T>(who: Person, route: keyof typeof FIGURES_FOR, read: () => Promise<T>): Promise<T> {
  return FIGURES_FOR[route].some((sub) => canOpenSub(who, 'sakuna', sub))
    ? read()
    : Promise.reject(new ApiError(403, 'NO_ACCESS', 'Not in your access'));
}

/** A block's data only when the server could read all of it; otherwise null (shown as "not available", never 0). */
export function usable<T>(b: RegisterSource<T> | null | undefined): T | null {
  if (!b || !(b.status === 'available' || b.status === 'partial') || !b.data) return null;
  // A filter that rules the whole source out (e.g. "older app" only) leaves nothing to show for it.
  return (b.data as { excluded_by_filter?: boolean }).excluded_by_filter ? null : b.data;
}

/**
 * The banner line over the figures: how many reports are still open, and for which disaster. It names the reports, not
 * an "active event": a disaster marked Completed can still have a report waiting for its closure review (live run H3.4).
 */
export function openReportsLine(events: { name: string; active_cases: number }[] | null | undefined): string {
  if (!events?.length) return '';
  const [first] = events;
  if (events.length === 1) return `${first.active_cases} ${first.active_cases === 1 ? 'report' : 'reports'} still open: ${first.name}`;
  const named = events
    .slice(0, 2)
    .map((e) => `${e.name} (${e.active_cases})`)
    .join(', ');
  return 'Reports still open: ' + named + (events.length > 2 ? ' and ' + (events.length - 2) + ' more' : '');
}

/** A block's state for a figure: readable, ruled out by the person's own filter, or not in their access (or not available). */
export function blockState(b: RegisterSource<unknown> | null | undefined): 'ok' | 'filtered' | 'closed' | 'unavailable' {
  if (b && (b.data as { excluded_by_filter?: boolean } | null)?.excluded_by_filter) return 'filtered';
  if (usable(b)) return 'ok';
  return b?.status === 'unavailable' ? 'unavailable' : 'closed';
}

/** Today and 89 days before it, as Manila calendar dates: the register's default range, so figures and list match. `now`: `ServerClock.near()`. */
export function last90(now: Date | number = Date.now()): { from: string; to: string } {
  return { from: manilaDay(new Date(now).getTime() - 89 * 86400_000), to: manilaDay(now) };
}

/** Minutes as "42 min", "3 h 5 min", "2 d 4 h". */
export function duration(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return 'Not available';
  const m = Math.round(min);
  if (m < 60) return m + ' min';
  if (m < 1440) return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  const d = Math.floor(m / 1440),
    h = Math.floor((m % 1440) / 60);
  return d + ' d' + (h ? ' ' + h + ' h' : '');
}

/** Sorted rows for a bar list: biggest first, keys turned into labels; zero rows are kept only when `keepZero`. */
export function barRows(
  counts: Record<string, number> | null | undefined,
  label: (k: string) => string = (k) => k,
  keepZero = false,
): { key: string; label: string; value: number }[] {
  return Object.entries(counts ?? {})
    .filter(([, v]) => keepZero || v > 0)
    .map(([key, value]) => ({ key, label: label(key), value }))
    .sort((a, b) => b.value - a.value);
}

// ---------------------------------------------------------------- Dashboard redesign (API-DASHBOARDS §0, §1), additive

/** §0.3: the previous period's figures by dot path, each block with its own status. */
export interface Compared {
  basis: 'previous_period';
  range: { from: string; to: string };
  blocks: Record<string, RegisterSource<Record<string, number | null>>>;
}
/** §0.1 head fields every analytics reply carries from DB-04 on. */
export interface AnalyticsHead {
  generated_at?: string;
  test_data?: boolean;
  test_data_reasons?: string[];
  compare?: Compared | null;
  /** v0.7: up to three fixed-template sentences from available blocks; the export prints the same (Q-51). */
  summary?: string[];
}
export interface StepTiming {
  step: string;
  from_phase: string;
  to_phase: string;
  n: number;
  median_minutes: number | null;
  p90_minutes: number | null;
  basis: string;
}

/** The previous value of one figure, or null when the previous block can't show it (never a 0). */
export function previous(head: AnalyticsHead | null | undefined, block: string, path: string): number | null {
  const b = head?.compare?.blocks?.[block];
  if (!b || b.status !== 'available' || !b.data) return null;
  const v = b.data[path];
  return typeof v === 'number' ? v : null;
}

export interface SakunaSummary extends AnalyticsHead {
  contract: 'sakuna-analytics-summary-v1';
  range: AnalyticsRange;
  damage: RegisterSource<{
    basis: string;
    barangays_assessed: number;
    assessments_submitted: number;
    barangays_in_scope: number;
    by_barangay: { barangay_id: string; barangay: string; submitted: number }[];
  }>;
  stock: RegisterSource<{
    authority: 'test_only';
    lots: number;
    low_stock_lots: number;
    unknown_lots: number;
    items_low: {
      lot_id: string;
      lot_code: string;
      item_id: string;
      item: string;
      warehouse_id: string;
      warehouse: string;
      available: string | null;
      line: string;
      unit_code: string;
    }[];
  }>;
  relief: RegisterSource<{
    basis: string;
    authority: 'test_only';
    releases_in_range: number;
    pending_review?: number | null;
    pending_review_reason?: 'ANALYTICS_LOCAL_LIMIT' | 'NOT_BY_BARANGAY' | 'NOT_BY_EVENT' | null;
    by_warehouse: { warehouse_id: string; warehouse: string; releases: number }[];
    /** 30 Nov 2026: barangays with a release in the range, most first, and what was released (one row per item and unit). */
    relief_by_barangay?: ReliefByBarangay[];
    relief_by_item?: ReliefByItem[];
  }>;
  not_available: NotAvailable[];
}

/** The overview's reads (DB-13): the three v1.5 endpoints with `compare=previous`, and the DB-12 summary. */
@Injectable({ providedIn: 'root' })
export class SakunaOverviewApi {
  private readonly api = inject(ApiClient);
  incidents(q: Record<string, string>, signal?: AbortSignal) {
    return this.api.get<IncidentAnalytics & AnalyticsHead>('/staff/sakuna-analytics/incidents', { query: q, signal });
  }
  /** Centres take no incident type. */
  centres(q: Record<string, string>, signal?: AbortSignal) {
    const { type: _t, ...rest } = q;
    return this.api.get<CentreAnalytics & AnalyticsHead>('/staff/sakuna-analytics/evacuation-centres', { query: rest, signal });
  }
  /** Advisories are not filtered by barangay or incident type (the endpoint takes neither). */
  advisories(q: Record<string, string>, signal?: AbortSignal) {
    const { type: _t, barangay_id: _b, ...rest } = q;
    return this.api.get<AdvisoryAnalytics & AnalyticsHead>('/staff/sakuna-analytics/advisories', { query: rest, signal });
  }
  summary(q: Record<string, string>, signal?: AbortSignal) {
    const { type: _t, ...rest } = q;
    return this.api.get<SakunaSummary>('/staff/sakuna-analytics/summary', { query: rest, signal });
  }
}

// ---------------------------------------------------------------- Sakuna dashboard additions (owner, 30 Nov 2026), additive

/** An active incident on the map and in the queue (`GET …/incidents`, field `active`). Newest update first, at most 200. */
export interface ActiveIncident {
  id: string;
  reference_no: string;
  type: string;
  barangay: string;
  phase: string;
  /** What the review decided ("duplicate", "not_actionable"…), null before one; a server before 25 Dec 2026 leaves it out. */
  decision?: string | null;
  lat: number | null;
  lng: number | null;
  updated_at: string;
  sos: boolean;
  /** Command cases only today (received to closure review); a `legacy` row would open its older-app record. */
  source?: 'command' | 'legacy';
}
export interface ActiveIncidents {
  total: number;
  /** The received reports still to validate, over every active one (server of 25 Dec 2026): not the ones only to be closed. */
  awaiting_validation?: number;
  with_location: number;
  items: ActiveIncident[];
}
/**
 * The reports still to validate: the server's own count, or on an older server the received ones listed, without those
 * already reviewed as a duplicate or not actionable (they only wait to be closed).
 */
export const awaitingValidation = (d: ActiveIncidents): number =>
  d.awaiting_validation ?? d.items.filter((x) => x.phase === 'received' && !noTeamOutcome(x.decision)).length;
/** An advisory in effect now (`GET …/advisories`, field `in_effect_items`), newest first, at most 20. */
export interface AdvisoryInEffect {
  id: string;
  title: string;
  level: 'danger' | 'warning' | 'info';
  area_label: string;
  published_at: string;
  event_id: string | null;
}
/** Recorded needs of the families checked in now (`GET …/evacuation-centres`, field `support_needs`). */
export interface SupportNeeds {
  families_sheltered: number;
  families_with_record: number;
  needs: { key: string; label: string; families: number }[];
  by_centre: { centre_id: string; needs: Record<string, number> }[];
}
export interface ReliefByBarangay {
  barangay_id: string;
  barangay: string;
  releases: number;
  families: number;
}
export interface ReliefByItem {
  item: string;
  /** An exact decimal, as stock's `available` ("12.500"). */
  quantity: string;
  unit: string;
}
/** Why `support_needs` is null: no roster to read, or no "View evacuee needs" (then the needs are not shown at all). */
export type SupportNeedsReason = 'ROSTER_NOT_AVAILABLE' | 'NEEDS_NOT_GRANTED' | null;

/** The reason a block shows when the server is older than these fields. */
export const NEEDS_LATEST_SERVER = 'NEEDS_LATEST_SERVER';
const isSource = (v: unknown): v is RegisterSource<unknown> =>
  !!v && typeof v === 'object' && 'status' in v && 'data' in v && typeof (v as { status: unknown }).status === 'string';

/**
 * One of the 30 Nov 2026 fields as a source the blocks read. The server sends `active`, `in_effect_items`,
 * `open_centres`, `families_sheltered` and `support_needs` at the top of the reply, null when the block they come from is
 * denied or unavailable; `relief_by_barangay` and `relief_by_item` sit inside the relief block's data. A null field takes
 * the state of its source block (the first of `blocks` the person can't read), so it reads "not in your access" or "not
 * available", never 0. A reply without the field at all is from an older server: `unavailable` with
 * NEEDS_LATEST_SERVER, so the block says so calmly and the rest of the page works. Null while there is no reply.
 */
export function newField<T>(
  reply: object | null | undefined,
  key: string,
  blocks: string[],
  reason?: string | null,
): RegisterSource<T> | null {
  if (!reply) return null;
  const r = reply as Record<string, unknown>;
  const top = r[key];
  if (isSource(top)) return top as RegisterSource<T>;
  if (top !== undefined && top !== null) return { status: 'available', reasons: [], complete: true, checked_at: '', data: top as T };
  const srcs = blocks.map((b) => r[b]).filter(isSource);
  for (const src of srcs) {
    const d = src.data as Record<string, unknown> | null;
    if (d && d[key] !== undefined && d[key] !== null) return { ...src, data: d[key] as T };
  }
  const closed = srcs.find((src) => !src.data && (src.status === 'denied' || src.status === 'unavailable'));
  if (closed) return { ...closed, data: null };
  if (top === null || srcs.some((src) => src.data && (src.data as Record<string, unknown>)[key] === null))
    return { status: 'unavailable', reasons: reason ? [reason] : [], complete: false, checked_at: '', data: null };
  return { status: 'unavailable', reasons: [NEEDS_LATEST_SERVER], complete: false, checked_at: '', data: null };
}
export const needsLatest = (s: RegisterSource<unknown> | null | undefined) => !!s?.reasons?.includes(NEEDS_LATEST_SERVER);
