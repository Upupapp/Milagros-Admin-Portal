import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { RegisterSource } from './incident-register-api';
import { AnalyticsHead, AnalyticsRange, NotAvailable, Trend } from './sakuna-analytics-api';
import { num } from './money';

/**
 * Dashboard redesign DB-20, DB-21 (API-DASHBOARDS §2): `GET /staff/service-analytics?kind=dokyu|tulong`, one reply per
 * overview with its own block per source. Counts equal `/staff/requests` for the same filters and scope. Status words
 * are the stored ones. Working days are Mon–Fri; holidays are not stored (Q-48). A null figure is "not recorded" or
 * "too few", never a 0.
 */
export interface Spread {
  basis?: string;
  n: number;
  median_days: number | null;
  p90_days: number | null;
}
export interface WaitingItem {
  id: string;
  reference_no: string;
  type_name: string;
  barangay: string;
  since: string;
  days_waiting: number;
  /** Whole hours waited (3 h 45 min is 3); an older server leaves it out. */
  hours_waiting?: number;
}
export interface StageRow {
  status: string;
  open: number;
  days_in_stage: Spread;
  oldest: WaitingItem | null;
}
export interface ServiceRowFigures {
  service_key: string;
  item: string;
  status: string;
  open: number;
  open_with_flags: number;
  released_in_range: number;
  median_working_days: number | null;
  p90_working_days: number | null;
  /** `processing_days_max` (Q-58); null = no published time, so no chip. */
  target_working_days: number | null;
  /** v0.7: reached Mark to Release in range, and the median working days to get there (the published-time measure). */
  ready_in_range?: number;
  median_working_days_to_ready?: number | null;
  within_target: { n: number; count: number } | null;
  overdue_open: number | null;
}
export interface QueueFigures {
  by_status: Record<string, number>;
  open: number;
  total: number;
  filed_in_range: number;
  filed_trend: Trend;
  decided_in_range: { total: number; approved: number; rejected: number };
  time_to_decide: Spread;
  released_in_range: number;
  turnaround: Spread & {
    median_working_days: number | null;
    p90_working_days: number | null;
    distribution_working_days: { working_days: string; count: number }[];
  };
  /** v0.7: measured to Mark to Release; {n: 0} when a target exists but nothing became ready; null with no target anywhere. */
  within_published_time: { basis?: string; n: number; count: number; services_with_target: number } | null;
  ready_in_range?: number;
  to_ready?: { basis: string; n: number; median_working_days: number | null; p90_working_days: number | null };
  /** v0.7: requests filed in range, by their status now. */
  filed_by_status?: Record<string, number>;
  /** v0.7: Approved or at Mark to Release, oldest approval first (at most 50; total is all). */
  awaiting_release?: {
    statuses: string[];
    total: number;
    items: (WaitingItem & {
      status: string;
      /** Tulong, null when none was entered; missing on older servers. */ amount_approved_centavos?: number | null;
    })[];
  };
  overdue_open: number | null;
  stages: StageRow[];
  services: ServiceRowFigures[];
  oldest_open: WaitingItem | null;
  working_days_note: string;
}
export type AgeBand = '0-17' | '18-59' | '60+' | 'not_recorded';
export interface AgeCount {
  band: AgeBand;
  count: number | null;
  display: string;
  suppressed: 'under_5' | 'hidden' | 'range' | null;
  range: { min: number; max: number } | null;
}
export interface BudgetFigures {
  id: string;
  version: number;
  amount_centavos: number;
  period: { from: string; to: string };
  set_by: string;
  updated_at: string;
  cash_released_centavos: number;
  cash_payouts_without_amount?: number;
  cash_released_scope: 'whole_lgu' | 'your_barangays';
  set_aside_centavos: number | null;
  set_aside_reason: string | null;
  remaining_centavos: number | null;
  remaining_reason: string | null;
}
export interface ServiceAnalytics extends AnalyticsHead {
  contract: 'service-analytics-v1';
  kind: 'dokyu' | 'tulong';
  range: AnalyticsRange;
  queue: RegisterSource<QueueFigures>;
  pickup: RegisterSource<{ waiting: number; oldest: WaitingItem[] }>;
  fees?: RegisterSource<{
    basis: string;
    authority: string;
    payments: number;
    gross_centavos: number;
    refunded_centavos: number;
    net_centavos: number;
  }>;
  cash?: RegisterSource<{
    basis: string;
    cash_released_centavos: number;
    cash_payouts: number;
    cash_payouts_without_amount: number;
    goods_payouts: number;
    service_payouts: number;
  }>;
  classes?: RegisterSource<{
    basis: string;
    approved_applicants: number;
    by_class: Record<string, number>;
    with_none_of_these: number;
    profile_not_found: number;
    note: string;
    /**
     * Owner, 30 Nov 2026: the same approved applicants by their age today, always the four bands in this order, adding
     * up to `approved_applicants`. Absent from an older server. The owner's lighter small-number rule (30 Nov 2026): a
     * band of 1 to 4 people is count null, `suppressed: 'under_5'`, with `display` "fewer than 5" (a `range`, if ever
     * sent, is drawn as one); with fewer than 5 people served in all, `by_age_hidden_table` is true and `by_age_sentence`
     * says why.
     */
    by_age?: AgeCount[];
    by_age_hidden_table?: boolean;
    by_age_sentence?: string | null;
  }>;
  budgets?: RegisterSource<{
    incomplete?: boolean;
    programmes: { service_key: string; item: string; reason: string | null; budget: BudgetFigures | null }[];
  }>;
  not_available: NotAvailable[];
}

export interface ProcessingDays {
  service_key: string;
  kind: 'dokyu' | 'tulong';
  processing_days_max: number | null;
  version: number;
  set_by: string | null;
  updated_at: string | null;
}
export interface ProgrammeBudget {
  id: string;
  version: number;
  service_key: string;
  amount_centavos: number;
  period: { from: string; to: string };
  note?: string | null;
  set_by: string;
  updated_at: string;
}
/** v0.7: one change to a programme's budget, from the audit log (QA2-18). */
export interface BudgetChange {
  action: 'set' | 'removed';
  at: string;
  by: string;
  period: { from: string; to: string };
  from_centavos: number | null;
  to_centavos: number | null;
  note: string | null;
}

@Injectable({ providedIn: 'root' })
export class ServiceAnalyticsApi {
  private readonly api = inject(ApiClient);
  get(kind: 'dokyu' | 'tulong', q: Record<string, string>, signal?: AbortSignal) {
    return this.api.get<ServiceAnalytics>('/staff/service-analytics', { query: { ...q, kind }, signal });
  }
  // §2.2 staff inputs (Q-58, Q-49): managers only (Approve on the item, or Super Admin; Q-57 interim). Audited.
  processingDays(key: string) {
    return this.api.get<ProcessingDays>('/staff/services/' + encodeURIComponent(key) + '/processing-days');
  }
  setProcessingDays(key: string, days: number | null, expectedVersion?: number) {
    return this.api.put<ProcessingDays>('/staff/services/' + encodeURIComponent(key) + '/processing-days', {
      processing_days_max: days,
      ...(expectedVersion !== undefined ? { expected_version: expectedVersion } : {}),
    });
  }
  budgets(key: string) {
    return this.api.get<{ service_key: string; item: string; items: ProgrammeBudget[]; history?: BudgetChange[] }>(
      '/staff/tulong-programmes/' + encodeURIComponent(key) + '/budgets',
    );
  }
  removeBudget(key: string, periodFrom: string, expectedVersion: number) {
    return this.api.delete<{ removed: true }>('/staff/tulong-programmes/' + encodeURIComponent(key) + '/budget', {
      query: { period_from: periodFrom, expected_version: expectedVersion },
    });
  }
  setBudget(
    key: string,
    body: { period_from: string; period_to: string; amount_centavos: number; note?: string; expected_version?: number },
  ) {
    return this.api.put<ProgrammeBudget>('/staff/tulong-programmes/' + encodeURIComponent(key) + '/budget', body);
  }
}

/** Working-day buckets for "How long releases take" (§7.3): Same day, 1 … 6, "7 or more". Nothing is estimated. */
export function releaseBuckets(dist: { working_days: string; count: number }[]): { key: string; label: string; value: number }[] {
  const at = (k: string) => dist.find((d) => d.working_days === k)?.count ?? 0;
  const rows = [{ key: '0', label: 'Same day', value: at('0') }];
  for (let i = 1; i <= 6; i++) rows.push({ key: String(i), label: i + (i === 1 ? ' working day' : ' working days'), value: at(String(i)) });
  const more = dist.filter((d) => d.working_days.endsWith('+') || Number(d.working_days) >= 7).reduce((n, d) => n + d.count, 0);
  rows.push({ key: '7+', label: '7 or more', value: more });
  return rows;
}
/** Days with one decimal: "1.2 days", "1 day". */
export function days(n: number | null | undefined, unit: 'days' | 'working days' = 'days'): string {
  if (n === null || n === undefined) return 'Not available';
  const v = Math.round(n * 10) / 10;
  return num(v, 1) + ' ' + (v === 1 ? unit.replace(/s$/, '') : unit);
}
/** A wait in words: "under 1 day" below one day (a whole number of days would read "0 days"), otherwise days. */
export function waitDays(n: number, hours?: number | null): string {
  // The server's exact whole hours win over its rounded days: 3 h 45 min is 3 hours, never 5.
  if (typeof hours === 'number' && Number.isFinite(hours)) {
    if (hours < 1) return 'under 1 hour';
    const [v, unit] = hours < 24 ? [Math.floor(hours), ' hour'] : [Math.floor(hours / 24), ' day'];
    return v + unit + (v === 1 ? '' : 's');
  }
  // QA3-P05: the server's own words for a wait: under a day in hours ("5 hours", "under 1 hour"), else whole days.
  if (!Number.isFinite(n)) return 'Not recorded';
  if (n < 1) {
    const h = Math.round(n * 24);
    return h < 1 ? 'under 1 hour' : h + (h === 1 ? ' hour' : ' hours');
  }
  const d = Math.round(n);
  return d + (d === 1 ? ' day' : ' days');
}
