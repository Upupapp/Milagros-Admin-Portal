import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { RegisterSource, filterQuery } from './incident-register-api';

/**
 * Sakuna v2 §3 (API-CONTRACT §2): compact analytics from the server. Every block is one data source with its own
 * permission; a block that is denied or unavailable is shown as such, never as zero. Missing values are `null`.
 */
export interface Trend { bucket: 'day' | 'week'; points: { start: string; count: number }[] }
export interface Timing { n: number; median_minutes: number | null; p90_minutes: number | null; basis: string }
export interface AnalyticsRange { from: string; to: string; basis?: string }
export interface NotAvailable { metric: string; reason?: string }

export interface IncidentAnalytics {
  contract: string;
  generated_at?: string;
  range: AnalyticsRange;
  command: RegisterSource<{
    total: number;
    by_phase: Record<string, number>;
    by_type: Record<string, number>;
    by_barangay: { barangay_id?: string; barangay: string; count: number }[];
    by_source: Record<string, number>;
    by_staff_channel?: Record<string, number>;
    by_reported_urgency?: Record<string, number>;
    by_reviewed_severity?: Record<string, number>;
    resolution?: Record<string, number>;
    trend: Trend;
    timings: Record<string, Timing | number>;
    excluded_by_filter?: boolean;
  }>;
  legacy: RegisterSource<{
    total: number;
    by_status: Record<string, number>;
    by_type: Record<string, number>;
    by_barangay: { barangay_id?: string; barangay: string; count: number }[];
    trend: Trend;
    timings: Record<string, Timing | number>;
    excluded_by_filter?: boolean;
  }>;
  not_available: NotAvailable[];
}

export interface CentreAnalytics {
  contract: string;
  range?: AnalyticsRange;
  /** Older centre list (Evacuation centres sub); occupancy is hand-typed, never admissions. */
  listing: RegisterSource<{
    total: number;
    sample: number;
    by_reported_status: Record<string, number>;
    manual_occupancy: { label: string; items: { centre_id: string; name: string; capacity: number; reported_occupancy: number; is_sample: boolean }[] };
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
    by_centre: { centre_id: string; name: string; barangay?: string; approved?: boolean; present: number | null; reserved: number | null; capacity: number | null; residual: number | null; families_present?: number | null }[];
    excluded: { centre_id: string; label: string; reasons: string[] }[];
  }>;
  flows: RegisterSource<{ bucket: 'day' | 'week'; basis: string; points: { start: string; arrived_people: number; checked_out_people: number; transfer_departed_people: number; transfer_received_people: number }[] }>;
  not_available: NotAvailable[];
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
    expired_published: number;
    published_trend: Trend;
  }>;
  legacy: RegisterSource<{
    created_in_range: number;
    by_status: Record<string, number>;
    by_level: Record<string, number>;
    in_effect_now: number;
    notices_addressed: number;
    published_trend: Trend;
  }>;
  not_available: NotAvailable[];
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

/** A block's data only when the server could read all of it; otherwise null (shown as "not available", never 0). */
export function usable<T>(b: RegisterSource<T> | null | undefined): T | null {
  if (!b || !(b.status === 'available' || b.status === 'partial') || !b.data) return null;
  // A filter that rules the whole source out (e.g. "older app" only) leaves nothing to show for it.
  return (b.data as { excluded_by_filter?: boolean }).excluded_by_filter ? null : b.data;
}

/** A block's state for a figure: readable, ruled out by the person's own filter, or not in their access (or not available). */
export function blockState(b: RegisterSource<unknown> | null | undefined): 'ok' | 'filtered' | 'closed' | 'unavailable' {
  if (b && (b.data as { excluded_by_filter?: boolean } | null)?.excluded_by_filter) return 'filtered';
  if (usable(b)) return 'ok';
  return b?.status === 'unavailable' ? 'unavailable' : 'closed';
}

/** Today and 89 days before it, as Manila calendar dates: the register's default range, so figures and list match. */
export function last90(now = new Date()): { from: string; to: string } {
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' });
  return { from: day(new Date(now.getTime() - 89 * 86400_000)), to: day(now) };
}

/** Minutes as "42 min", "3 h 5 min", "2 d 4 h". */
export function duration(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return 'Not available';
  const m = Math.round(min);
  if (m < 60) return m + ' min';
  if (m < 1440) return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d + ' d' + (h ? ' ' + h + ' h' : '');
}

/** Sorted rows for a bar list: biggest first, keys turned into labels; zero rows are kept only when `keepZero`. */
export function barRows(counts: Record<string, number> | null | undefined, label: (k: string) => string = (k) => k, keepZero = false): { key: string; label: string; value: number }[] {
  return Object.entries(counts ?? {}).filter(([, v]) => keepZero || v > 0).map(([key, value]) => ({ key, label: label(key), value })).sort((a, b) => b.value - a.value);
}
