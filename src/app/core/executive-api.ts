import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { EventStatus } from './disaster-states';
export type ExecutiveKind = 'executive' | 'situation' | 'vulnerability' | 'evacuation' | 'damage' | 'afteraction';
export interface ExecutiveContext {
  person_id: string;
  offices: { id: string; name: string }[];
  barangays: { id: string; name: string }[];
  roles: { id: string; title: string; office: string }[];
  /** Live test F4.1 (24 Dec 2026): each disaster adds `state`, `open` and `ended_on` (absent on an older server). */
  events: (EventStatus & { id: string; name: string; started_on: string })[];
}
export interface ExecutiveParams {
  kind: ExecutiveKind;
  event_id: string;
  office_ids: string[];
  barangay_ids: string[];
  from: string;
  through: string;
  cutoff: string | null;
  source_basis?: 'current_scoped';
}
export interface ExecutiveMetric {
  domain: string;
  metric: string;
  label: string;
  kind: 'Snapshot' | 'Flow';
  unit: string;
  validation: 'Validated' | 'Preliminary' | 'Unknown';
  value: string | null;
  known: number;
  unknown: number;
  coverage: string[];
  qualification: string;
  source?: ExecutiveCurrentSource['source'];
  dimensions?: { warehouse_id: string; item_id: string; unit_code: string; precision: number } | null;
}
export interface ExecutiveProvenance {
  ref: string;
  source: 'S08';
  revision: number;
  content_revision: number;
  observed_at: string | null;
  recorded_at: string;
  recorded_status: string;
  digest: string;
  barangay_id: string;
  office_id: string;
}
export interface ExecutiveCurrentSource {
  source: 'command' | 'household_support' | 'preparedness' | 'centre_readiness' | 'relief_inventory';
  status: 'available' | 'partial' | 'denied' | 'unavailable';
  checked_at: string;
  scope_basis: string;
  office_application: 'filtered' | 'not_applicable';
  office_ids: string[] | null;
  barangay_ids: string[] | null;
  complete: boolean;
  known_records: number | null;
  unknown_records: number | null;
  reasons: string[];
  oldest_updated_at: string | null;
  newest_updated_at: string | null;
  earliest_expires_at: string | null;
  provenance_ref: string | null;
  source_digest: string | null;
}
export interface ExecutiveAggregateProvenance {
  ref: string;
  source: ExecutiveCurrentSource['source'];
  checked_at: string;
  digest: string;
  record_count: number;
  oldest_updated_at: string | null;
  newest_updated_at: string | null;
  office_ids: string[] | null;
  barangay_ids: string[];
  inspection: 'summary_only';
}
interface ExecutiveManifestCommon {
  kind: ExecutiveKind;
  params: ExecutiveParams;
  effective_cutoff: string;
  generated_at: string;
  event_name: string;
  display_timezone: 'Asia/Manila';
  interval_semantics: 'inclusive';
  scope_key: string;
  units_policy: 'separate_units_and_loss_categories';
  metrics: ExecutiveMetric[];
  dependencies: { domain: string; reason: string }[];
  improvements: {
    id: string;
    version: number;
    stage: 'open' | 'in_progress' | 'completed';
    barangay_id: string;
    office_id: string;
    due: string;
    evidence_recorded: boolean;
    owner_recorded: boolean;
    measure_recorded: boolean;
  }[];
}
export type ExecutiveManifest = ExecutiveManifestCommon &
  (
    | {
        schema_version: 'S09-1';
        cutoff_mode: 'current_atomic' | 'historical_known_at';
        provenance: ExecutiveProvenance[];
        current_sources?: never;
      }
    | {
        schema_version: 'S09-2';
        source_basis: 'current_scoped';
        event_role: 'filing_context_only';
        period_application: 'period_not_applied_to_current_snapshot';
        cutoff_mode: 'current_atomic';
        current_sources: ExecutiveCurrentSource[];
        provenance: ExecutiveAggregateProvenance[];
      }
  );
export interface ExecutiveReport {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  manifest: ExecutiveManifest;
  manifest_sha256: string;
}
export interface ExecutivePlan {
  finding: string;
  observed_at: string;
  evidence: string;
  owner_role_id: string;
  due: string;
  success_measure: string;
}
export interface ExecutiveImprovement {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  report_id: string;
  event_id: string;
  barangay_id: string;
  office_id: string;
  plan: ExecutivePlan;
  stage: 'open' | 'in_progress' | 'completed';
  completion: string;
  completed_at: string | null;
}
export interface ExecutiveHistory {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
  improvement_id: string;
  event_id: string;
  report_id: string;
  office_id: string;
  barangay_id: string;
  actor_user_id: string;
  acting_person_id: string;
  action: string;
  recorded_at: string;
  snapshot: ExecutiveImprovement;
}
export interface ExecutivePage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface ExecutiveComparison {
  compatible: boolean;
  reason: string;
  rows: { metric: string; unit: string; validation: string; current: string | null; previous: string | null; delta: string | null }[];
}
export const emptyExecutivePlan = (): ExecutivePlan => ({
  finding: '',
  observed_at: '',
  evidence: '',
  owner_role_id: '',
  due: '',
  success_measure: '',
});
@Injectable({ providedIn: 'root' })
export class ExecutiveApi {
  private api = inject(ApiClient);
  context(signal?: AbortSignal) {
    return this.api.get<ExecutiveContext>('/staff/disaster-report-context', { signal });
  }
  list(params: Pick<ExecutiveParams, 'event_id' | 'office_ids' | 'barangay_ids'>, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ExecutivePage<ExecutiveReport>>('/staff/disaster-reports', {
      query: {
        event_id: params.event_id,
        office_ids: params.office_ids.join(','),
        barangay_ids: params.barangay_ids.join(','),
        limit: 25,
        cursor,
      },
      signal,
    });
  }
  generate(params: ExecutiveParams, client_uuid: string, dispatchGuard?: () => boolean) {
    return this.api.post<ExecutiveReport>(
      '/staff/disaster-reports',
      { ...params, client_uuid },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<ExecutiveReport>('/staff/disaster-reports/' + id, { signal });
  }
  export(id: string, format: 'json' | 'csv' | 'xlsx', signal?: AbortSignal) {
    return this.api.getBlob('/staff/disaster-reports/' + id + '/export', { query: { format }, signal });
  }
  compare(id: string, other: string, signal?: AbortSignal) {
    return this.api.get<ExecutiveComparison>('/staff/disaster-reports/' + id + '/compare/' + other, { signal });
  }
  provenance(id: string, ref: string, signal?: AbortSignal) {
    return this.api.get<{ assessment_id: string; history_id: string | null; route: string }>(
      '/staff/disaster-reports/' + id + '/provenance/' + ref,
      { signal },
    );
  }
  improvements(report: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ExecutivePage<ExecutiveImprovement>>('/staff/disaster-reports/' + report + '/improvements', {
      query: { limit: 25, cursor },
      signal,
    });
  }
  improvement(id: string, signal?: AbortSignal) {
    return this.api.get<ExecutiveImprovement>('/staff/report-improvements/' + id, { signal });
  }
  create(body: { client_uuid: string; report_id: string; barangay_id: string; office_id: string; plan: ExecutivePlan }) {
    return this.api.post<ExecutiveImprovement>('/staff/report-improvements', body);
  }
  save(id: string, body: { client_uuid: string; expected_version: number; plan: ExecutivePlan }) {
    return this.api.patch<ExecutiveImprovement>('/staff/report-improvements/' + id, body);
  }
  close(id: string, body: { client_uuid: string; expected_version: number; evidence: string; attested: true }) {
    return this.api.post<ExecutiveImprovement>('/staff/report-improvements/' + id + '/close', body);
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<ExecutivePage<ExecutiveHistory>>('/staff/report-improvements/' + id + '/history', {
      query: { limit: 25, cursor },
      signal,
    });
  }
}
