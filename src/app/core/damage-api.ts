import type { Hazard, Level } from './disasters-api';
import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, describeError, type FieldLabels } from './api-client';
import { DISASTER_ENDED } from './error-copy';
import { dateTime, fmtDate } from './dates';
import { num, pesoText } from './money';
export const DAMAGE_KINDS = ['housing', 'infrastructure', 'agriculture', 'livelihood'] as const;
export const DAMAGE_LABELS = { housing: 'Housing', infrastructure: 'Infrastructure', agriculture: 'Agriculture', livelihood: 'Livelihood' };
export interface DamageContext {
  person_id: string;
  office_ids: string[];
  offices: { id: string; name: string }[];
  barangays: { id: string; name: string }[];
  /** True from the server version on that takes a report given by phone or radio without a photo; an older one leaves it out. */
  photo_optional_by_phone?: boolean;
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
  if (value === null) return 'Not recorded';
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return 'Invalid PHP';
  return pesoText(value);
}
/** " (85 families)" after a barangay's name or its report; nothing when the report gave no count. */
export function familiesOf(r: DamageAssessment): string {
  const f = r.data.families;
  return f === null ? '' : ` (${num(f)} ${f === 1 ? 'family' : 'families'})`;
}
export interface DamageFact {
  label: string;
  value: string;
  /** Which block of the check step it belongs to: where it came from, the four counts, or everything else. */
  part: 'where' | 'counts' | 'rest';
}
/** One of each unit a need is counted in. */
const ONE_UNIT: Record<string, string> = {
  families: 'family',
  households: 'household',
  persons: 'person',
  litres: 'liter',
  units: 'unit',
  packs: 'pack',
};
/**
 * The unit as it is read: the server's "litres" is spelled the way the portal spells it, and beside an amount of 1 it is
 * the singular ("1 pack", "1 family"; 28 Dec 2026).
 */
export const unitWord = (unit: string, quantity?: string | number | null) =>
  quantity !== null && quantity !== undefined && String(quantity).trim() !== '' && Number(quantity) === 1
    ? (ONE_UNIT[unit] ?? unit)
    : unit === 'litres'
      ? 'liters'
      : unit;
/** The amounts of every kind added up, exact to the centavo; null when no amount was given. */
export function damageTotal(kinds: { known_sum_php: string | null }[]): string | null {
  const known = kinds.map((k) => /^(\d+)(?:\.(\d{1,2}))?$/.exec(k.known_sum_php ?? '')).filter((m) => m !== null);
  if (!known.length) return null;
  const centavos = known.reduce((sum, m) => sum + BigInt(m[1] + (m[2] ?? '').padEnd(2, '0')), 0n);
  return centavos / 100n + '.' + (centavos % 100n).toString().padStart(2, '0');
}
/** What an assessment says, one line per fact, in plain words (review, check before sending, history, compare). Names
 *  that cannot be looked up are counted, never shown as record numbers (E2E review, 16 Dec 2026). */
export function damageFacts(
  d: DamageContent,
  names: { family: (id: string) => string; person: (id: string) => string; owner: (id: string) => string },
): DamageFact[] {
  const count = (n: number | null) => (n === null ? 'Not recorded' : String(n));
  const list = (ids: string[], name: (id: string) => string) => {
    const known = ids.map(name);
    return !ids.length ? 'None' : known.every(Boolean) ? known.join(', ') : ids.length + ' selected';
  };
  const damage = d.categories.filter(damageFilled);
  const rest: Omit<DamageFact, 'part'>[] = [
    { label: 'Families selected', value: list(d.family_ids, names.family) },
    { label: 'People selected', value: list(d.person_ids, names.person) },
    ...(d.complete_coverage ? [{ label: 'Everyone counted is selected', value: 'Yes' }] : []),
    ...(damage.length
      ? damage.map((c) => ({
          label: DAMAGE_LABELS[c.kind] + ' damage',
          value: [damageMoney(c.estimate_php), c.description, c.source].filter(Boolean).join(' · '),
        }))
      : [{ label: 'Damage by category', value: 'None recorded' }]),
    ...(d.needs.length
      ? d.needs.map((n) => ({
          label: 'Need: ' + (n.description || 'Not described'),
          value: [
            n.quantity === null ? 'Quantity not recorded' : n.quantity + ' ' + unitWord(n.unit, n.quantity),
            'follow-up by ' + (names.owner(n.owner_person_id) || 'a staff member not in your list'),
            n.proposed_resource_ref ? 'reference ' + n.proposed_resource_ref : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }))
      : [{ label: 'Needs', value: 'None recorded' }]),
    { label: 'Files attached', value: String(d.evidence_ids.length) },
  ];
  return [
    { part: 'where', label: 'Date and time', value: d.observed_at ? dateTime(d.observed_at) : 'Not recorded' },
    { part: 'where', label: 'How checked', value: d.method ? d.method + (notSeenYet(d) ? ' · ' + NOT_SEEN : '') : 'Not recorded' },
    { part: 'where', label: 'Reported by', value: d.source || 'Not recorded' },
    { part: 'counts', label: 'Families affected', value: count(d.families) },
    { part: 'counts', label: 'People affected', value: count(d.people) },
    { part: 'counts', label: 'Houses totally damaged', value: count(d.houses_total) },
    { part: 'counts', label: 'Houses partly damaged', value: count(d.houses_partial) },
    ...rest.map((f) => ({ ...f, part: 'rest' as const })),
  ];
}
/** The answers under "How checked" that this page's rules look at (S14, 26 Dec 2026). The server reads the same words. */
export const PHONE_CALL = 'Phone or radio call';
export const ON_SITE = ['House-to-house visit', 'Site visit'];
export const NOT_SEEN = 'Not seen on site yet';
/** Given by phone or radio, and nobody went there yet: it may be sent without a photo, and every page says so. */
export function notSeenYet(d: { method: string }): boolean {
  const ways = d.method.split(';').map((w) => w.trim());
  return ways.includes(PHONE_CALL) && !ways.some((w) => ON_SITE.includes(w));
}
/** A category with anything written in it; the server always keeps all four. */
export const damageFilled = (c: DamageContent['categories'][number]) => c.estimate_php !== null || !!c.description || !!c.source;
/**
 * Date and time refused by the server (25 Dec 2026): it names the box and why, `IN_FUTURE` or `BEFORE_DISASTER_STARTED`
 * with the disaster's first day. An older server names neither, so its refusal keeps the general line.
 */
export function damageDateRefused(error: unknown): { before: boolean; started_on: string | null } | null {
  if (!(error instanceof ApiError) || error.code !== 'INVALID_DAMAGE_CONTENT') return null;
  const d = (error.details ?? {}) as { field?: unknown; reason?: unknown; started_on?: unknown };
  if (d.field !== 'observed_at' && !/observed/i.test(JSON.stringify(d))) return null;
  return { before: d.reason === 'BEFORE_DISASTER_STARTED', started_on: typeof d.started_on === 'string' ? d.started_on : null };
}
/**
 * A damage refusal in plain words. With the report's box names (damage-checks.ts `damageFieldLabels`), a refused value
 * names its box; a date in the future names Date and time (matrix G J24).
 */
export function damageError(error: unknown, labels?: FieldLabels) {
  if (error instanceof ApiError) {
    const date = damageDateRefused(error);
    if (date?.before)
      return `Date and time can’t be before the disaster started${date.started_on ? ' (' + fmtDate(date.started_on) + ')' : ''}. Choose a time on or after that day, then save again.`;
    if (date) return 'Date and time can’t be later than now. Change it, then save again.';
    const copy: Record<string, string> = {
      VERSION_CONFLICT:
        'Someone else saved this assessment while you were working. Your changes are still here. Compare the two before you save.',
      IDEMPOTENCY_CONFLICT: 'This was already sent with different details. Reload the assessment, check it, then try again.',
      ASSESSMENT_ALREADY_EXISTS: 'This barangay already has an assessment for this disaster. Open that one, or choose another barangay.',
      ASSESSMENT_LOCKED: 'This assessment was already sent, so it is locked. A municipal reviewer can return it for correction.',
      EVIDENCE_REVIEW_REQUIRED: 'Open every attached file and tick that you checked it before validating.',
      EVIDENCE_UNAVAILABLE:
        'An attached file cannot be opened right now, so this cannot be sent or validated. Attach it again, or return the assessment for correction.',
      IDENTITY_SOURCE_CHANGED:
        'A selected family changed since this was sent. Return the assessment for correction so the family list can be checked.',
      OFFICE_OUT_OF_SCOPE: 'You are no longer assigned to this office, so its assessments were closed.',
      SUBMISSION_EVIDENCE_REQUIRED:
        'Fill in the date and time, How checked and Reported by, and attach at least one file before you send it.',
      // Edge matrix I31 (24 Dec 2026): the refusal and the next step, never the "newer version" panel.
      EVENT_ENDED: DISASTER_ENDED,
      INVALID_TRANSITION: 'This assessment moved to another step while you had it open. Reload the page to see where it stands now.',
    };
    if (Object.hasOwn(copy, error.code)) return copy[error.code];
  }
  return describeError(error, labels);
}
/**
 * RG4g (25 Dec 2026): the line when no clear answer came to a save, a send or a decision. Between why and what to press it says
 * what isn't known and what is kept, e.g. `noAnswerLine(e, 'this report isn’t saved yet.', 'try again.')`.
 */
export function noAnswerLine(error: unknown, state: string, again: string): string {
  const offline = error instanceof ApiError && (error.status === 0 || error.status === 408);
  return offline
    ? `The server can’t be reached, so ${state} Check your connection, then ${again}`
    : `Something went wrong, so ${state} Wait a moment, then ${again}`;
}
/**
 * Edge matrix I31 (24 Dec 2026): only a version clash (someone saved this assessment first) opens the "Someone saved a
 * newer version" panel. Every other refusal (an ended disaster, a locked or already-made assessment, a changed family)
 * shows its own line and next step.
 */
export const damageVersionClash = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && (error.code === 'VERSION_CONFLICT' || error.code === 'STALE');
/** Every disaster event (up to 200), so a picker never misses an older one. */
export async function allDamageEvents(api: Pick<DamageApi, 'events'>, signal?: AbortSignal): Promise<DamageEvent[]> {
  const out: DamageEvent[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 4; i++) {
    const page = await api.events(cursor, signal);
    out.push(...page.items);
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return out;
}
/** Every assessment of one event the person may see. */
export async function allDamageAssessments(api: Pick<DamageApi, 'list'>, event: string, signal?: AbortSignal): Promise<DamageAssessment[]> {
  const out: DamageAssessment[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 4; i++) {
    const page = await api.list(event, cursor, signal);
    out.push(...page.items);
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return out;
}
/**
 * The three figures in the Damage & needs banner, the same on every page of it. Matrix G Q6/G5.4 (24 Dec 2026): like the
 * Summary, only validated reports are counted as figures; a report sent and not yet checked is counted apart as waiting,
 * and a draft or a returned report is in neither.
 */
export function damageFigures(rows: DamageAssessment[]): { value: string; label: string }[] {
  const sum = (list: DamageAssessment[], key: 'families' | 'houses_total') => {
    const known = list.map((r) => r.data[key]).filter((v): v is number => typeof v === 'number');
    // Nothing reported is 0; a report that left the figure blank is a dash, never 0.
    return known.length ? String(known.reduce((a, b) => a + b, 0)) : list.length ? '–' : '0';
  };
  const valid = rows.filter((r) => r.status === 'validated'),
    waiting = rows.filter((r) => r.status === 'submitted');
  return [
    { value: sum(valid, 'families'), label: 'families, validated' },
    { value: sum(waiting, 'families'), label: 'families, waiting for review' },
    { value: sum(valid, 'houses_total'), label: 'houses totally damaged, validated' },
  ];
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
  createEvent(body: { client_uuid: string; name: string; started_on: string; source?: string | null; hazard?: Hazard; level?: Level }) {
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
  /** Everyone who can be named for a need in this office and barangay, by name. */
  ownerList(office_id: string, barangay_id: string, signal?: AbortSignal) {
    return this.api.get<{ items: DamageOwner[] }>('/staff/damage-owners', { query: { office_id, barangay_id }, signal });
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
