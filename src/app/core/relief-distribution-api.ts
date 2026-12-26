import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { AnalyticsRange, NotAvailable } from './sakuna-analytics-api';

/** One item and unit released (an item released in two units has a row per unit). Quantities are exact decimal strings. */
export interface ReliefItemFigures {
  item_id: string;
  item: string;
  unit: string;
  quantity: string;
  releases: number;
}

/**
 * Relief distribution report (owner, 1 Dec 2026; `GET /staff/sakuna-analytics/relief-distribution`): relief releases in a
 * period by the barangay each was authorised for and by item, with totals and the newest releases. Relief & logistics
 * View and a relief office; only barangays in the person's Sakuna scope are named; no family or person is named.
 */
export interface ReliefDistribution {
  contract: 'sakuna-relief-distribution-v1';
  generated_at: string;
  timezone: 'Asia/Manila';
  range: AnalyticsRange;
  filters: { barangay_ids: string[]; event_id: string | null };
  authority: 'test_only';
  test_data?: boolean;
  test_data_reasons?: string[];
  totals: { releases: number; families: number; releases_without_family: number; barangays: number };
  by_barangay: { barangay_id: string; barangay: string; releases: number; families: number; items: ReliefItemFigures[] }[];
  by_item: (ReliefItemFigures & { families: number; barangays: number })[];
  newest: { recorded_at: string; barangay: string; item: string; quantity: string; unit: string; warehouse: string }[];
  left_out: { no_barangay_recorded: number; outside_your_barangays: number };
  not_available: NotAvailable[];
}

/** The report's filters as the server reads them: days, and barangay ids separated by commas (none: every barangay in scope). */
export interface ReliefDistributionQuery {
  from: string;
  to: string;
  barangay_ids?: string;
  /** One disaster's releases (by the relief operation's disaster link); none: every release. */
  event_id?: string;
}

@Injectable({ providedIn: 'root' })
export class ReliefDistributionApi {
  private readonly api = inject(ApiClient);
  get(q: ReliefDistributionQuery, signal?: AbortSignal) {
    const query: Record<string, string> = {
      from: q.from,
      to: q.to,
      ...(q.barangay_ids ? { barangay_ids: q.barangay_ids } : {}),
      ...(q.event_id ? { event_id: q.event_id } : {}),
    };
    return this.api.get<ReliefDistribution>('/staff/sakuna-analytics/relief-distribution', { query, signal });
  }
}
