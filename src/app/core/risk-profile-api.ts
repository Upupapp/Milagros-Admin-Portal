import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { PlanningDomain } from './preparedness-api';

/** Living people in the registry for one barangay (null without Residents › Resident registry). */
export interface RiskPeople {
  people: number;
  households: number;
  families: number;
  children: number;
  seniors: number;
  pwd: number;
  solo_parent: number;
  four_ps: number;
  farmer: number;
  fisherfolk: number;
  households_with: { senior: number; pwd: number; four_ps: number; solo_parent: number };
}
export type RiskGroup = 'validated' | 'pending' | 'stale' | 'unassessed';
export interface RiskRow {
  barangay_id: string;
  barangay: string;
  group: RiskGroup;
  risk: 'high' | 'moderate' | 'low' | 'unassessed';
  freshness: 'current' | 'stale' | 'unknown';
  validation: 'draft' | 'pending' | 'validated';
  hazard: string;
  assessed_on: string | null;
  expires_on: string | null;
  exposed_households: number | null;
  capacity: number | null;
  capacity_source: string;
  assets: string;
  gaps: string;
  checks: { domain: PlanningDomain; owner: string; status: 'unknown' | 'open' | 'complete' }[];
  /** `counted` only for a validated assessment within its review date: then `complete` is the readiness count. */
  readiness: { counted: boolean; complete: number; open: number; unknown: number };
  people: RiskPeople | null;
  incidents_12mo: number | null;
}
/** One barangay's page only (`barangay_id`): each part is null when it is not in the person's access. */
export interface RiskDetail {
  /** Disasters with a validated damage assessment for this barangay, newest first. */
  disasters: { id: string; name: string; started_on: string | null; families_affected: number | null; evacuated: number | null }[] | null;
  /** Incidents received in the last 12 months; pins only for those with a map location. */
  incidents: { total: number; located: number; pins: { lat: number; lng: number; flood: boolean }[] } | null;
  /** Evacuation centers in this barangay, as their profiles report them. */
  centres: { id: string; name: string; capacity: number | null; services: string[]; status: string }[] | null;
  /** Command response teams that cover this barangay. */
  teams: { name: string; office: string; coverage: string[]; status: string }[] | null;
  /** Directory contacts for this barangay. */
  contacts: number | null;
}
export interface RiskProfiles {
  as_of: string;
  access: { people: boolean; incidents: boolean };
  items: RiskRow[];
  trend: { bucket: 'month'; points: { start: string; count: number }[] } | null;
  detail?: RiskDetail | null;
}

/** The five planning checks in the order the assessment lists them, with the words the portal uses. */
export const CHECKS: { domain: PlanningDomain; label: string }[] = [
  { domain: 'assistance', label: 'Assessment & assistance' },
  { domain: 'response', label: 'Response & transport' },
  { domain: 'centres', label: 'Centers' },
  { domain: 'relief', label: 'Relief' },
  { domain: 'communication', label: 'Communication' },
];

/** Readiness in words (owner, 11 Dec 2026): 5 Ready, 3–4 Partly ready, 0–2 Needs support. */
export function readinessWord(complete: number): 'Ready' | 'Partly ready' | 'Needs support' {
  return complete >= 5 ? 'Ready' : complete >= 3 ? 'Partly ready' : 'Needs support';
}
/** A small count (1 to 4) reads "<5", so a few people in one barangay cannot be singled out. */
export function small(n: number): string {
  return n > 0 && n < 5 ? '<5' : n.toLocaleString('en-PH');
}
export const GROUP_WORDS: Record<RiskGroup, string> = {
  validated: 'Validated',
  pending: 'Not official yet',
  stale: 'Review expired',
  unassessed: 'Not assessed',
};

/** `GET /staff/barangay-risk-profiles`: one row per barangay you cover, or one barangay with its incidents by month. */
@Injectable({ providedIn: 'root' })
export class RiskProfileApi {
  private api = inject(ApiClient);
  list(signal?: AbortSignal) {
    return this.api.get<RiskProfiles>('/staff/barangay-risk-profiles', { signal });
  }
  one(barangayId: string, signal?: AbortSignal) {
    return this.api.get<RiskProfiles>('/staff/barangay-risk-profiles', { query: { barangay_id: barangayId }, signal });
  }
}
