import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, describeError } from './api-client';
export const DAMAGE_KINDS = ['housing', 'infrastructure', 'agriculture', 'livelihood'] as const;
export const DAMAGE_LABELS = { housing: 'Housing', infrastructure: 'Infrastructure', agriculture: 'Agriculture', livelihood: 'Livelihood' };
export interface DamageContext {
  person_id: string;
  office_ids: string[];
  offices: { id: string; name: string }[];
  barangays: { id: string; name: string }[];
}
export interface DamageEvent {
  id: string;
  version: number;
  name: string;
  started_on: string;
  source: string | null;
  created_at: string;
  updated_at: string;
}
export interface DamageFamily {
  id: string;
  name: string;
  version: number;
  people: { id: string; name: string; canonical_key: string }[];
}
export interface DamageOwner {
  person_id: string;
  name: string;
}
export interface DamageNeed {
  description: string;
  quantity: string | null;
  unit: 'families' | 'persons' | 'kg' | 'litres' | 'units' | 'packs';
  owner_person_id: string;
  proposed_resource_ref: string | null;
}
export interface DamageContent {
  observed_at: string | null;
  source: string;
  method: string;
  families: number | null;
  people: number | null;
  family_ids: string[];
  person_ids: string[];
  complete_coverage: boolean;
  houses_total: number | null;
  houses_partial: number | null;
  categories: { kind: (typeof DAMAGE_KINDS)[number]; estimate_php: string | null; description: string; source: string }[];
  needs: DamageNeed[];
  evidence_ids: string[];
}
export interface DamageAssessment {
  id: string;
  version: number;
  event_id: string;
  barangay_id: string;
  barangay: string;
  office_id: string;
  content_revision: number;
  status: 'draft' | 'submitted' | 'correction' | 'validated';
  data: DamageContent;
  submitted_revision: number | null;
  validated_revision: number | null;
  identity_fingerprint: string | null;
  canonical_person_keys: string[];
  review_source: string;
  correction_reason: string;
  created_at: string;
  updated_at: string;
}
export interface DamageEvidence {
  id: string;
  mime: string;
  size: number;
  sha256: string;
  original_name: string | null;
  available: boolean;
}
export interface DamageFile extends Omit<DamageEvidence, 'available'> {
  purpose: string;
  attached: boolean;
  scan_status: 'skipped' | 'clean' | 'infected' | 'pending';
}
export interface DamageBundle {
  assessment: DamageAssessment;
  evidence: DamageEvidence[];
  evidence_digest: string;
  validation_current: boolean;
  currentness_reasons: string[];
  resource_handoff: { state: 'pending'; verified: false };
}
export interface DamageHistory {
  id: string;
  assessment_id: string;
  action: string;
  actor_user_id: string;
  acting_person_id: string;
  occurred_at: string;
  recorded_at: string;
  source: string;
  snapshot: DamageAssessment;
}
export interface DamagePage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface DamageSum {
  known_sum: number | null;
  unknown_record_count: number;
}
export interface DamageAggregate {
  event_id: string;
  cutoff: string;
  sources: { id: string; version: number; content_revision: number }[];
  excluded_count: number;
  families: DamageSum;
  people: DamageSum;
  houses_total: DamageSum;
  houses_partial: DamageSum;
  unique_identified_families: number;
  unique_identified_people: number;
  deduplicated_totals_complete: boolean;
  category_estimates: { kind: (typeof DAMAGE_KINDS)[number]; known_sum_php: string | null; unknown_record_count: number }[];
  economic_loss_total: null;
  needs: (DamageNeed & { assessment_id: string; verified: false })[];
}
export const emptyDamageContent = (): DamageContent => ({
  observed_at: null,
  source: '',
  method: '',
  families: null,
  people: null,
  family_ids: [],
  person_ids: [],
  complete_coverage: false,
  houses_total: null,
  houses_partial: null,
  categories: DAMAGE_KINDS.map((kind) => ({ kind, estimate_php: null, description: '', source: '' })),
  needs: [],
  evidence_ids: [],
});
export function damageMoney(value: string | null) {
  if (value === null) return 'Unknown';
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return 'Invalid PHP';
  const [whole, part = ''] = value.split('.');
  return '₱' + BigInt(whole).toLocaleString('en-PH') + '.' + part.padEnd(2, '0');
}
export function damageContentEntries(d: DamageContent) {
  return [
    'Observed ' + (d.observed_at ?? 'Unknown') + ' · source ' + d.source + ' · method ' + d.method,
    'Reported families ' + (d.families ?? 'Unknown') + ' / people ' + (d.people ?? 'Unknown'),
    'Totally damaged houses ' + (d.houses_total ?? 'Unknown') + ' / partially ' + (d.houses_partial ?? 'Unknown'),
    'Family IDs ' +
      (d.family_ids.join(', ') || 'None') +
      ' · person IDs ' +
      (d.person_ids.join(', ') || 'None') +
      ' · complete coverage ' +
      d.complete_coverage,
    ...d.categories.map((c) => DAMAGE_LABELS[c.kind] + ': ' + damageMoney(c.estimate_php) + ' · ' + c.description + ' · ' + c.source),
    ...d.needs.map(
      (n) =>
        'Need ' +
        n.description +
        ' · ' +
        (n.quantity ?? 'Unknown') +
        ' ' +
        n.unit +
        ' · owner ' +
        n.owner_person_id +
        ' · proposed unverified resource ' +
        (n.proposed_resource_ref ?? 'None'),
    ),
    'Evidence IDs ' + (d.evidence_ids.join(', ') || 'None'),
  ];
}
export function damageError(error: unknown) {
  if (error instanceof ApiError) {
    const copy: Record<string, string> = {
      VERSION_CONFLICT:
        'Another client changed this assessment. Input is retained. Compare the latest version before deliberately replacing or re-entering it.',
      IDEMPOTENCY_CONFLICT:
        'This command reference was used with different input. No automatic retry is safe; compare the current record and deliberately prepare a new action.',
      ASSESSMENT_ALREADY_EXISTS:
        'An assessment already exists for this event and barangay. Open that record; no second assessment was created.',
      ASSESSMENT_LOCKED:
        'Submitted or validated content is locked. A municipal reviewer must explicitly return it for correction before editing.',
      EVIDENCE_REVIEW_REQUIRED: 'Open every current original file and confirm you checked them before validation.',
      EVIDENCE_UNAVAILABLE:
        'Original evidence bytes are unavailable. Validation/submission cannot use metadata alone; correction remains available.',
      IDENTITY_SOURCE_CHANGED: 'Family membership changed. Request a correction, review the roster and submit again before validation.',
      OFFICE_OUT_OF_SCOPE: 'This office is outside your current assignment. Protected assessment data has been cleared.',
      SUBMISSION_EVIDENCE_REQUIRED: 'Record assessment time, source, method and at least one available original before submitting.',
    };
    if (copy[error.code]) return copy[error.code];
  }
  return describeError(error);
}
@Injectable({ providedIn: 'root' })
export class DamageApi {
  readonly api = inject(ApiClient);
  context(signal?: AbortSignal) {
    return this.api.get<DamageContext>('/staff/damage-context', { signal });
  }
  events(cursor?: string, signal?: AbortSignal) {
    return this.api.get<DamagePage<DamageEvent>>('/staff/damage-events', { query: { limit: 50, cursor }, signal });
  }
  createEvent(body: { client_uuid: string; name: string; started_on: string; source?: string | null }) {
    return this.api.post<DamageEvent>('/staff/damage-events', body);
  }
  list(event_id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<DamagePage<DamageAssessment>>('/staff/damage-assessments', { query: { event_id, limit: 50, cursor }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<DamageBundle>('/staff/damage-assessments/' + id, { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<DamagePage<DamageHistory>>('/staff/damage-assessments/' + id + '/history', {
      query: { limit: 50, cursor },
      signal,
    });
  }
  families(barangay: string, office_id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<DamagePage<DamageFamily>>('/staff/damage-barangays/' + barangay + '/families', {
      query: { office_id, limit: 50, cursor },
      signal,
    });
  }
  owner(person: string, office_id: string, barangay_id: string, signal?: AbortSignal) {
    return this.api.get<DamageOwner>('/staff/damage-owners/' + encodeURIComponent(person), { query: { office_id, barangay_id }, signal });
  }
  create(
    b: { client_uuid: string; event_id: string; barangay_id: string; office_id: string; data: DamageContent },
    dispatchGuard?: () => boolean,
  ) {
    return this.api.post<DamageBundle>('/staff/damage-assessments', b, { retryUnauthorized: false, dispatchGuard });
  }
  save(id: string, b: { client_uuid: string; expected_version: number; data: DamageContent }, dispatchGuard?: () => boolean) {
    return this.api.patch<DamageBundle>('/staff/damage-assessments/' + id, b, { retryUnauthorized: false, dispatchGuard });
  }
  command(
    id: string,
    kind: 'submit' | 'validate' | 'correction',
    b: {
      client_uuid: string;
      expected_version: number;
      source: string;
      reason?: string;
      evidence_attested?: boolean;
      evidence_digest?: string;
    },
    dispatchGuard?: () => boolean,
  ) {
    return this.api.post<DamageBundle>(
      '/staff/damage-assessments/' + id + '/' + kind,
      b,
      kind === 'submit' || kind === 'validate' ? { retryUnauthorized: false, dispatchGuard } : {},
    );
  }
  aggregate(event: string, signal?: AbortSignal) {
    return this.api.get<DamageAggregate>('/staff/damage-events/' + event + '/consolidation', { signal });
  }
  upload(file: File, dispatchGuard?: () => boolean) {
    const data = new FormData();
    data.append('file', file, file.name);
    return this.api.post<DamageFile>('/files', data, { query: { purpose: 'damage_evidence' }, retryUnauthorized: false, dispatchGuard });
  }
  metadata(id: string, signal?: AbortSignal) {
    return this.api.get<DamageFile>('/files/' + id, { signal });
  }
  raw(assessment: string, file: string, signal?: AbortSignal) {
    return this.api.getBlob('/staff/damage-assessments/' + assessment + '/evidence/' + file + '/raw', { signal });
  }
}
