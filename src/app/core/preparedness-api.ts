import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, describeError } from './api-client';
export type PlanningDomain = 'assistance' | 'response' | 'centres' | 'relief' | 'communication';
export interface PlanningCheck {
  id: string;
  domain: PlanningDomain;
  owner: string;
  evidence: string;
  status: 'unknown' | 'open' | 'complete';
  confirmed: { actor_user_id: string; at: string } | null;
}
export interface AssessmentFields {
  hazard: string;
  risk: 'high' | 'moderate' | 'low' | 'unassessed';
  source: string;
  assessed_on: string | null;
  method: string;
  expires_on: string | null;
  exposed_households: number | null;
  vulnerable_groups: string;
  household_refs: string[];
  assets: string;
  assets_source: string;
  capacity: number | null;
  capacity_source: string;
  gaps: string;
}
export interface LiveAssessment extends AssessmentFields {
  id: string;
  version: number;
  barangay_id: string;
  barangay: string;
  created_at: string;
  updated_at: string;
  validation: { state: 'draft' | 'pending' | 'validated'; source: string; actor_user_id: string | null; at: string | null };
  publication: { actor_user_id: string; at: string; revision: number } | null;
  actions: PlanningCheck[];
}
export interface PreparednessBundle {
  assessment: LiveAssessment;
  freshness: 'current' | 'stale' | 'unknown';
  group: 'validated' | 'pending' | 'stale' | 'unassessed';
  planning_only: true;
}
export interface PreparednessPage {
  items: PreparednessBundle[];
  total: number;
  groups: Record<string, number>;
  next_cursor: string | null;
}
export interface PlanningRow extends PlanningCheck {
  barangay_id: string;
  barangay: string;
  assessment_version: number;
  planning_only: true;
}
export interface PlanningPage {
  items: PlanningRow[];
  total: number;
  next_cursor: string | null;
}
export interface PreparednessWrite {
  expected_version: number;
  fields?: Partial<AssessmentFields>;
  actions?: { id: string; owner?: string; evidence?: string; status?: PlanningCheck['status'] }[];
  validation?: { state: LiveAssessment['validation']['state']; source: string };
}
export const FIELD_KEYS: (keyof AssessmentFields)[] = [
  'hazard',
  'risk',
  'source',
  'assessed_on',
  'method',
  'expires_on',
  'exposed_households',
  'vulnerable_groups',
  'household_refs',
  'assets',
  'assets_source',
  'capacity',
  'capacity_source',
  'gaps',
];
export function assessmentFields(a: LiveAssessment): AssessmentFields {
  return Object.fromEntries(FIELD_KEYS.map((k) => [k, structuredClone(a[k])])) as unknown as AssessmentFields;
}
export function preparednessError(e: unknown) {
  if (e instanceof ApiError) {
    const copy: Record<string, string> = {
      VERSION_CONFLICT:
        'Someone else changed this assessment. Your draft is kept. Compare the latest saved version before you discard or re-enter changes.',
      INVALID_ASSESSMENT_DATES: 'Assessment date cannot be in the future; expiry cannot precede assessment.',
      ASSESSMENT_EVIDENCE_REQUIRED: 'Record current assessment/expiry dates, hazard, category, source and method before validation.',
      REVALIDATION_REQUIRED: 'Save evidence first, reload, then validate the current saved version.',
      VALIDATION_REQUIRED: 'Validate current saved evidence before publishing.',
      READINESS_EVIDENCE_REQUIRED: 'Planning completion requires its own owner and evidence.',
      INVALID_HOUSEHOLD_REFERENCE: 'Household references must be unique existing households in this barangay.',
    };
    if (copy[e.code]) return copy[e.code];
  }
  return describeError(e);
}
@Injectable({ providedIn: 'root' })
export class PreparednessApi {
  private api = inject(ApiClient);
  private path(id: string) {
    return '/staff/barangays/' + encodeURIComponent(id) + '/preparedness';
  }
  list(query: Record<string, string | number | boolean | undefined>, signal?: AbortSignal) {
    return this.api.get<PreparednessPage>('/staff/barangay-preparedness', { query, signal });
  }
  planning(query: Record<string, string | number | boolean | undefined>, signal?: AbortSignal) {
    return this.api.get<PlanningPage>('/staff/preparedness-actions', { query, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<PreparednessBundle>(this.path(id), { signal });
  }
  save(id: string, write: PreparednessWrite) {
    return this.api.patch<PreparednessBundle>(this.path(id), write);
  }
  publish(id: string, expected_version: number, published: boolean) {
    return this.api.patch<PreparednessBundle>(this.path(id) + '/publication', { expected_version, published });
  }
  history(id: string, cursor?: string) {
    return this.api.get<{
      items: { id: string; reason: string; actor_user_id: string | null; created_at: string }[];
      next_cursor: string | null;
    }>(this.path(id) + '/history', { query: { limit: 20, cursor } });
  }
}
