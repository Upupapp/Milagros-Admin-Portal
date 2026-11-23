import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, FieldLabels, describeError } from './api-client';

/**
 * Sakuna restructure step 7 (Kim, 20 Nov 2026): barangay updates. The barangay hall sends a birth, a death or a move in
 * or out for its own barangay (`Submit barangay updates`); the municipality approves or rejects it before the registry
 * changes. All routes are the server's (`/staff/barangay-updates`), limited to the person's barangays.
 */
export type UpdateKind = 'born' | 'died' | 'moved_in' | 'moved_out';
export type UpdateStatus = 'Pending Review' | 'Approved' | 'Rejected';
export type ProofKind = 'death_certificate' | 'barangay_certification' | 'birth_certificate' | 'other';
export type SupportingKind = 'medical_certificate' | 'burial_permit';
export type ChildRelationship = 'Son' | 'Daughter' | 'Grandchild' | 'Other Relative' | 'Non-Relative';

export interface PersonRef {
  kind: 'individual' | 'member';
  id: string;
}

export interface BarangayUpdate {
  id: string;
  version: number;
  kind: UpdateKind;
  status: UpdateStatus;
  barangay_id: string;
  barangay: string;
  event_on: string;
  person: (PersonRef & { name: string }) | null;
  family_id: string | null;
  child: { full_name: string; sex: string; relationship_to_head: string } | null;
  moved_to: string | null;
  arrival: { head_name: string; people: number; came_from: string; purok: string } | null;
  proof_kind: ProofKind | null;
  supporting_kind: SupportingKind | null;
  proof_file_ids: string[];
  note: string;
  submitted_by_name: string;
  submitted_at: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  decision_reason: string | null;
  /** What approval changed, in a plain sentence. */
  effect: string | null;
  /** The signed-in staff member may approve or reject it now. */
  can_decide: boolean;
}

/** A resident or household member the update can name (`GET …/people`). */
export interface PickPerson {
  kind: 'individual' | 'member';
  id: string;
  name: string;
  family_id: string | null;
  family_name: string | null;
  birthdate: string | null;
  deceased_on: string | null;
  moved_out_on: string | null;
}

export interface PickFamily {
  id: string;
  family_name: string;
  head_name: string;
  members: number;
}

export interface BarangayUpdateDetail extends BarangayUpdate {
  subject: {
    person: (PickPerson & { barangay: string; sex: string | null; moved_to: string | null }) | null;
    family: (PickFamily & { barangay: string }) | null;
  };
  proof: { id: string; name: string; mime: string; size: number }[];
}

export interface UpdateCounts {
  all: number;
  born: number;
  died: number;
  moved_in: number;
  moved_out: number;
}

export interface UpdatePage {
  items: BarangayUpdate[];
  next_cursor: string | null;
  counts: UpdateCounts;
}

export interface UpdateQuery {
  status?: UpdateStatus;
  kind?: UpdateKind;
  barangay_id?: string;
  cursor?: string | null;
  limit?: number;
}

export interface UpdateSubmit {
  client_uuid: string;
  kind: UpdateKind;
  barangay_id: string;
  event_on: string;
  person?: PersonRef;
  family_id?: string;
  child?: { full_name: string; sex: 'Male' | 'Female'; relationship_to_head?: ChildRelationship };
  moved_to?: string;
  arrival?: { head_name: string; people: number; came_from: string; purok?: string };
  proof_kind?: ProofKind;
  supporting_kind?: SupportingKind;
  proof_file_ids?: string[];
  note?: string;
}

export interface UploadedProof {
  id: string;
  original_name: string | null;
  mime: string;
  size: number;
}

/** The kinds in the order the page shows them. */
export const UPDATE_KINDS: { key: UpdateKind; chip: string; label: string }[] = [
  { key: 'born', chip: 'Born', label: 'Birth' },
  { key: 'died', chip: 'Died', label: 'Death' },
  { key: 'moved_in', chip: 'Moved in', label: 'Moved in' },
  { key: 'moved_out', chip: 'Moved out', label: 'Moved out' },
];
export const UPDATE_STATUSES: UpdateStatus[] = ['Pending Review', 'Approved', 'Rejected'];
export const kindLabel = (k: UpdateKind) => UPDATE_KINDS.find((x) => x.key === k)?.label ?? k;

export const PROOF_LABELS: Record<ProofKind, string> = {
  death_certificate: 'Death certificate',
  barangay_certification: 'Barangay certification',
  birth_certificate: 'Birth certificate',
  other: 'Other document',
};
export const SUPPORTING_LABELS: Record<SupportingKind, string> = {
  medical_certificate: 'Medical certificate of death',
  burial_permit: 'Burial permit',
};

/** Who the update is about, in a few words. */
export function subjectOf(u: BarangayUpdate): string {
  if (u.person) return u.person.name;
  if (u.child) return u.child.full_name;
  if (u.arrival) return u.arrival.head_name + ' (' + u.arrival.people + (u.arrival.people === 1 ? ' person)' : ' people)');
  return '';
}

/** The submit form's fields by the server's paths, so a refusal names what to fix. */
export const SUBMIT_LABELS: FieldLabels = {
  '/kind': 'Update',
  '/barangay_id': 'Barangay',
  '/event_on': 'Date',
  '/person': 'Person',
  '/family_id': 'Family',
  '/child': 'Child',
  '/child/full_name': "Child's full name",
  '/child/sex': 'Sex',
  '/child/relationship_to_head': 'Place in the family',
  '/moved_to': 'Moved to',
  '/arrival': 'Arrival',
  '/arrival/head_name': 'Head of the family',
  '/arrival/people': 'Number of people',
  '/arrival/came_from': 'Came from',
  '/arrival/purok': 'Purok',
  '/proof_kind': 'Proof',
  '/supporting_kind': 'Supporting document',
  '/proof_file_ids': 'Proof files',
  '/note': 'Note',
};

/** A refusal in plain words. The server's own sentence is kept where it says more than the portal's copy would. */
export function updateProblem(e: unknown, labels?: FieldLabels): string {
  if (e instanceof ApiError && ['MISSING_ACTION', 'NOT_FOUND'].includes(e.code) && e.serverMessage?.trim()) return e.serverMessage.trim();
  return describeError(e, labels);
}

@Injectable({ providedIn: 'root' })
export class BarangayUpdatesApi {
  private readonly api = inject(ApiClient);
  private readonly base = '/staff/barangay-updates';

  list(q: UpdateQuery, signal?: AbortSignal) {
    return this.api.get<UpdatePage>(this.base, {
      query: { status: q.status, kind: q.kind, barangay_id: q.barangay_id, cursor: q.cursor ?? undefined, limit: q.limit },
      signal,
    });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<BarangayUpdateDetail>(this.base + '/' + encodeURIComponent(id), { signal });
  }
  /** The proof file's bytes, through the update's own authenticated read. */
  proof(id: string, fileId: string, signal?: AbortSignal) {
    return this.api.getBlob(this.base + '/' + encodeURIComponent(id) + '/proof/' + encodeURIComponent(fileId), { signal });
  }
  people(barangay_id: string, q: string, signal?: AbortSignal) {
    return this.api.get<{ items: PickPerson[] }>(this.base + '/people', { query: { barangay_id, q: q || undefined }, signal });
  }
  families(barangay_id: string, q: string, signal?: AbortSignal) {
    return this.api.get<{ items: PickFamily[] }>(this.base + '/families', { query: { barangay_id, q: q || undefined }, signal });
  }
  submit(body: UpdateSubmit) {
    return this.api.post<BarangayUpdate>(this.base, body, { retryUnauthorized: false });
  }
  decide(id: string, body: { expected_version: number; decision: 'approve' | 'reject'; reason?: string }) {
    return this.api.post<BarangayUpdate>(this.base + '/' + encodeURIComponent(id) + '/decision', body, { retryUnauthorized: false });
  }
  /** A proof file (`barangay_update_proof`: a picture or a PDF, up to 10 MB), uploaded before the update is sent. */
  upload(file: File) {
    const data = new FormData();
    data.append('file', file, file.name);
    return this.api.post<UploadedProof>('/files', data, { query: { purpose: 'barangay_update_proof' }, retryUnauthorized: false });
  }
}
