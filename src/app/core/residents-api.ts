import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';

/**
 * Residents, verification, households and duplicates from the backend (API mode, phase A2).
 * Every list is already limited to the person's barangays by the server; the portal never filters again.
 * Keys are the server's own (camelCase on resident DTOs, snake_case elsewhere).
 */

export interface Page<T> {
  items: T[];
  total?: number;
  next_cursor?: string | null;
}

export interface ResidentRow {
  id: string;
  residentNo: string;
  name: string;
  barangay: string;
  purok: string;
  address: string;
  birthdate: string | null;
  age: number | null;
  sex: string | null;
  civilStatus: string | null;
  mobile: string | null;
  email: string | null;
  occupation: string | null;
  education: string | null;
  classes: string[];
  joined: string;
  completeness: number;
  /** Portal status: Verified, Unverified or Rejected. */
  status: string;
  /** Stored queue label, e.g. Pending Review. */
  queue: string;
  blocked: boolean;
  source: string;
  version: number;
}

export interface ResidentDetail extends ResidentRow {
  householdId: string | null;
  completenessSections?: { overall: number; sections: Record<string, string> };
  emergency?: { name: string; relationship: string; phone: string };
  history: { what?: string; by?: string; at?: string; [k: string]: unknown }[];
}

/** Fields "Correct details" may change. The name is locked; moving barangay is a transfer. */
export interface ResidentPatch {
  birthdate?: string | null;
  sex?: 'Male' | 'Female' | null;
  civilStatus?: string | null;
  mobile?: string | null;
  email?: string | null;
  occupation?: string | null;
  education?: string | null;
  purok?: string | null;
  address?: string | null;
  classes?: string[];
  expected_version: number;
}

export const SEX = ['Male', 'Female'];
export const CIVIL_STATUS = ['Single', 'Married', 'Widowed', 'Separated', 'Divorced'];
export const EDUCATION = ['No Formal Education', 'Elementary', 'High School', 'Senior High School', 'Vocational', 'College', 'Post Graduate'];
export const CLASSES = ['Senior Citizen', 'Person with Disability (PWD)', 'Solo Parent', 'Registered Voter', '4Ps Beneficiary'];

export interface Submission {
  id: string;
  attempt: number;
  status: string;
  id_type: string;
  id_scan_file_id: string | null;
  selfie_file_id: string | null;
  submitted_at: string;
  decided_at: string | null;
  decided_by: string | null;
  checks: Record<string, boolean> | null;
  rejection: { reason: string; fixes: string; when?: string } | null;
}

export interface QueueRow extends Submission {
  resident_id: string;
  resident_no: string;
  name: string;
  barangay: string;
  account_status: string;
  blocked: boolean;
  waiting_days: number;
  can_review: boolean;
}

export interface VerificationDetail {
  submission: QueueRow;
  resident: ResidentRow;
  history: Submission[];
  checks: { key: string; step: string; label: string }[];
  rejections: { reason: string; fixes: string }[];
}

export type Decision =
  | { decision: 'approve'; checks: Record<string, boolean> }
  | { decision: 'reject'; reason: string; fixes: string; checks?: Record<string, boolean> };

export interface HouseholdRow {
  id: string;
  barangay: string;
  family_name: string;
  head_name: string;
  resident_no: string;
  members: number;
  updated_at: string;
}

export interface HouseholdMember {
  id: string;
  full_name: string;
  relationship_to_head: string;
  sex: string | null;
  age: number | null;
  occupation: string | null;
  linked_account_id: string | null;
}

export interface HouseholdDetail {
  id: string;
  barangay: string;
  address: string;
  purok: string;
  head: { account_id: string; resident_no: string; name: string } | null;
  info: Record<string, string | number | boolean | null>;
  families: { id: string; family_name: string; head_name: string; members: HouseholdMember[] }[];
  other_families: { id: string; family_name: string; head_name: string; members: HouseholdMember[] }[];
  counts: { families: number; residents: number };
  updated_at: string;
}

export interface DuplicateSide {
  account_id: string;
  resident_no: string;
  name: string;
  kind: string;
  verified: boolean;
  status: string;
  blocked: boolean;
  fields: [string, string][];
}

export interface DuplicatePair {
  id: string;
  ref: string;
  barangay: string;
  status: 'open' | 'settled' | string;
  resolution: string | null;
  outcome: string;
  match: { rule: string; fields: string[]; score: number };
  detected_by: string;
  detected_at: string;
  citizen_response: string | null;
  sides: DuplicateSide[];
  same: boolean[];
  can_reopen: boolean;
  merged_request_ids: string[];
  history: { what: string; by: string; at: string }[];
  version: number;
}

type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class ResidentsApi {
  private readonly api = inject(ApiClient);
  private readonly id = (x: string) => encodeURIComponent(x);

  residents(q: Query) {
    return this.api.get<Page<ResidentRow>>('/staff/residents', { query: q });
  }
  resident(id: string) {
    return this.api.get<ResidentDetail>('/staff/residents/' + this.id(id));
  }
  correct(id: string, patch: ResidentPatch) {
    return this.api.patch<ResidentDetail>('/staff/residents/' + this.id(id), patch);
  }
  transfer(id: string, barangay: string, reason: string) {
    return this.api.post<ResidentDetail>('/staff/residents/' + this.id(id) + '/transfer', { barangay, reason });
  }
  revoke(residentId: string, reason: string) {
    return this.api.post<unknown>('/staff/residents/' + this.id(residentId) + '/verification/revoke', { reason });
  }

  queue(q: Query) {
    return this.api.get<Page<QueueRow>>('/staff/verification-queue', { query: q });
  }
  verification(id: string) {
    return this.api.get<VerificationDetail>('/staff/verification/' + this.id(id));
  }
  decide(id: string, d: Decision) {
    return this.api.post<unknown>('/staff/verification/' + this.id(id) + '/decision', d);
  }

  households(q: Query) {
    return this.api.get<Page<HouseholdRow>>('/staff/households', { query: q });
  }
  household(id: string) {
    return this.api.get<HouseholdDetail>('/staff/households/' + this.id(id));
  }

  duplicates(q: Query) {
    return this.api.get<Page<DuplicatePair>>('/staff/duplicates', { query: q });
  }
  duplicate(id: string) {
    return this.api.get<DuplicatePair>('/staff/duplicates/' + this.id(id));
  }
  resolve(id: string, decision: 'same' | 'different', version: number, mergeRequests = false) {
    return this.api.post<DuplicatePair>('/staff/duplicates/' + this.id(id) + '/resolve', { decision, merge_requests: mergeRequests, expected_version: version });
  }
  reopen(id: string, reason: string) {
    return this.api.post<DuplicatePair>('/staff/duplicates/' + this.id(id) + '/reopen', { reason });
  }

  /** A short-lived signed URL for a private file (ID scan, selfie). */
  fileUrl(fileId: string) {
    return this.api.get<{ url: string }>('/files/' + this.id(fileId) + '/url');
  }
}

/** Manila calendar date of an ISO timestamp, e.g. "4 Oct 2026". */
export function manilaDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Pill tone for a resident or verification status. */
export function statusTone(s: string): string {
  if (/^(Verified|Approved|Settled)/i.test(s)) return 'green';
  if (/^(Rejected|Revoked|Blocked)/i.test(s)) return 'rose';
  if (/^(Pending|Resubmitted|Under|Unverified|Open)/i.test(s)) return 'gold';
  return 'slate';
}
