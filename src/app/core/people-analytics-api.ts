import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { RegisterSource } from './incident-register-api';
import { AnalyticsHead, AnalyticsRange, NotAvailable, Trend } from './sakuna-analytics-api';

/**
 * Dashboard redesign DB-30 and DB-32 (API-DASHBOARDS §3): `GET /staff/resident-analytics` and
 * `GET /staff/payment-analytics`. No population or census figure anywhere (Q-52). Age × sex arrives already suppressed
 * (Q-17): the portal shows `display` as it is and never works a hidden value out from the totals. Payments are test
 * payments only (Q-20).
 */
/** v0.7: `under_5` | `hidden` | `range` (a combined table shows the range the published parts allow, e.g. "12–20"). */
export interface ChannelGroup {
  key: 'resident_accounts' | 'staff_entered_people';
  label: string;
  rows: { channel: 'app' | 'walk_in' | 'outreach' | 'not_recorded'; count: number | null }[];
  recorded_since: string | null;
}
export interface Cell {
  value: number | null;
  display: string;
  suppressed: 'under_5' | 'hidden' | 'range' | null;
  range?: { min: number; max: number } | null;
}
export interface SuppressedTable {
  rows: string[];
  columns: string[];
  cells: Cell[][];
  row_totals: Cell[];
  column_totals: Cell[];
  total: number;
  hidden_table?: boolean;
  sentence?: string | null;
  rule: Record<string, string>;
}

export interface ResidentAnalytics extends AnalyticsHead {
  contract: 'resident-analytics-v1';
  range: AnalyticsRange;
  /** The sector every figure counts (the `sector` asked: `core/sectors.ts`); null for every resident. Absent on older replies. */
  sector?: string | null;
  registrations: RegisterSource<{
    registered: number;
    registered_in_range: number;
    by_week: Trend;
    by_barangay: { barangay_id: string; barangay: string; registered: number }[];
    note: string;
  }>;
  verification: RegisterSource<{
    waiting: number;
    by_status: Record<string, number>;
    oldest_waiting_days: number | null;
    oldest_waiting_hours?: number | null;
    waiting_by_age: { band: string; count: number }[];
    verified_in_range: number;
    rejected_in_range: number;
    time_to_verify: { basis: string; n: number; median_days: number | null; p90_days: number | null };
  }>;
  funnel: RegisterSource<{
    basis: string;
    signed_up: number;
    submitted_verification: number;
    verified: number;
    id_issued: number | null;
    id_claimed: number | null;
    id_issued_reason: string | null;
    id_claimed_reason: string | null;
    id_claimed_recorded_since: string | null;
  }>;
  digital_id: RegisterSource<{
    issued: number;
    by_status: Record<string, number>;
    claimed: number | null;
    not_claimed: number;
    not_recorded: number;
    recorded_since: string | null;
    claimed_basis: string;
    verified_without_id: number | null;
    verified_without_id_reason?: string | null;
  }>;
  channels: RegisterSource<{
    resident_accounts: { app: number; basis: string };
    /** v0.8: null past the household bound, with `reason`; the block is then partial and the App count stays. */
    staff_entered_people: {
      walk_in: number | null;
      outreach: number | null;
      not_recorded: number | null;
      basis: string;
      reason?: string | null;
    };
    recorded_since: string | null;
    /** v0.8 (UX-42): two kinds of record as two lists, in the server's words. Never added together. */
    groups: ChannelGroup[];
    not_summable: true;
  }>;
  households: RegisterSource<{
    households: number;
    with_another_member_on_the_app: number | null;
    with_another_member_reason?: string | null;
    note: string;
  }>;
  demographics: RegisterSource<{
    basis: string;
    unit?: string;
    barangays?: number;
    hidden_barangays?: number;
    age_by_sex: SuppressedTable;
    /** 2 Jan 2027: who the "Not stated" column is, in the server's words; null when there is nobody, absent on older replies. */
    not_stated?: string | null;
  }>;
  not_available: NotAvailable[];
}

export interface PaymentRow {
  ref: string;
  request_ref: string;
  item: string;
  barangay: string;
  method: string;
  amount_centavos: number;
  refunded_centavos: number;
  status: string;
  created_at: string;
  paid_at: string | null;
}
export interface PaymentAnalytics extends AnalyticsHead {
  contract: 'payment-analytics-v1';
  range: AnalyticsRange;
  test_payments_only?: boolean;
  collections: RegisterSource<{
    basis: string;
    payments: number;
    gross_centavos: number;
    refunded_centavos: number;
    net_centavos: number;
    average_centavos: number | null;
    by_method: { method: string; payments: number; net_centavos: number }[];
    e_wallet_share: { e_wallet_net_centavos: number; of_net_centavos: number } | null;
    by_service: { item: string; payments: number; net_centavos: number }[];
    net_by_day: { bucket: 'day' | 'week'; points: { start: string; net_centavos: number }[] };
    recent: PaymentRow[];
  }>;
  states: RegisterSource<{
    basis: string;
    started: number;
    by_status: Record<string, number>;
    problems: { failed: number; expired: number; refunded: number };
  }>;
  pending: RegisterSource<{ meaning: string; pending: number; oldest: PaymentRow[] }>;
  reconciliation: RegisterSource<{
    basis: string;
    days_in_range: number;
    days_reconciled: number;
    matched: number;
    discrepancies: number;
    by_kind: Record<string, number>;
  }>;
  not_available: NotAvailable[];
}

@Injectable({ providedIn: 'root' })
export class PeopleAnalyticsApi {
  private readonly api = inject(ApiClient);
  residents(q: Record<string, string>, signal?: AbortSignal) {
    return this.api.get<ResidentAnalytics>('/staff/resident-analytics', { query: q, signal });
  }
  payments(q: Record<string, string>, signal?: AbortSignal) {
    return this.api.get<PaymentAnalytics>('/staff/payment-analytics', { query: q, signal });
  }
}

/** Stored payment words, capitalised as the Transactions page shows them (Q-05). */
export const paymentWord = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
