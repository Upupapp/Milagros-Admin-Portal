import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, FieldLabels, describeError } from './api-client';
import { plainKey } from './plain-words';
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
  /** Who last changed the evidence (E2E 10 Dec 2026); they may not validate it. Absent on older assessments (see the history). */
  recorded_by_user_id?: string | null;
}
/**
 * One row of the assessment's history, newest first. `before` and `after` are the whole assessment either side of the
 * change. `actor_name` and `actor_role` name the staff person who acted and their role then; null on rows recorded
 * before 10 Dec 2026 and on the system's rows.
 */
export interface PreparednessHistoryItem {
  id: string;
  reason: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  created_at: string;
  before?: unknown;
  after?: unknown;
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
/** The evidence form's field names, used by its labels, its messages and the history. */
export const FIELD_LABELS: Record<keyof AssessmentFields, string> = {
  hazard: 'Recorded hazard',
  risk: 'Recorded risk category',
  source: 'Evidence source',
  assessed_on: 'Assessed on',
  method: 'Recorded method',
  expires_on: 'Review expiry',
  exposed_households: 'Exposed households',
  vulnerable_groups: 'Vulnerable-group planning notes',
  household_refs: 'Household references',
  assets: 'Proposed assets',
  assets_source: 'Asset evidence source',
  capacity: 'Proposed center capacity',
  capacity_source: 'Capacity evidence source',
  gaps: 'Gaps',
};
/** The server's field paths in the form's words, so a `VALIDATION_FAILED` names the field (see `describeError`). */
export const FIELD_PATHS: FieldLabels = {
  ...Object.fromEntries(FIELD_KEYS.map((k) => ['/fields/' + k, FIELD_LABELS[k]])),
  '/fields/household_refs/*': 'Household reference {n}',
  '/validation/source': 'Validation source',
  '/validation/state': 'Validation outcome',
};
/** What validation needs (the server's ASSESSMENT_EVIDENCE_REQUIRED): hazard, category, source, method, and current dates. */
const FOR_VALIDATION: (keyof AssessmentFields)[] = ['hazard', 'risk', 'source', 'assessed_on', 'method', 'expires_on'];
function blank(f: AssessmentFields, k: keyof AssessmentFields) {
  const v = f[k];
  if (k === 'risk') return v === 'unassessed';
  if (Array.isArray(v)) return !v.length;
  return v === null || (typeof v === 'string' && !v.trim());
}
/**
 * Bug 6 (E2E 10 Dec 2026): the evidence form's own rules, checked before it is sent, one sentence per field named by its
 * label. An empty form is not saved: it would record nothing, or wipe a recorded assessment. The rest are the sample
 * form's rules (`assessmentErrors` in preparedness-review.ts) and the server's date rule (INVALID_ASSESSMENT_DATES).
 */
/** The most households or places a barangay's assessment takes: a slip like 5000000 is stopped before it is saved. */
export const ASSESSMENT_COUNT_MAX = 100_000;
/** `saved` is the assessment as it is now: a larger number that was already saved may stay. */
export function evidenceProblems(f: AssessmentFields, today: string, saved?: AssessmentFields | null): string[] {
  if (FIELD_KEYS.every((k) => blank(f, k)))
    return [`Nothing is recorded yet. Fill in the evidence before you save: ${FOR_VALIDATION.map((k) => FIELD_LABELS[k]).join(', ')}.`];
  const out: string[] = [];
  for (const k of ['exposed_households', 'capacity'] as const) {
    const v = f[k];
    if (v !== null && (!Number.isInteger(v) || v < 0))
      out.push(`${FIELD_LABELS[k]}: enter a whole number of 0 or more, or leave it blank.`);
    else if (v !== null && v > ASSESSMENT_COUNT_MAX && v !== saved?.[k]) out.push(`${FIELD_LABELS[k]}: enter 100,000 or less.`);
  }
  if (f.capacity !== null && !f.capacity_source.trim())
    out.push(`${FIELD_LABELS.capacity_source}: fill this in when a center capacity is recorded.`);
  if (f.assessed_on && f.assessed_on > today) out.push(`${FIELD_LABELS.assessed_on}: the date can't be in the future.`);
  if (f.assessed_on && f.expires_on && f.expires_on < f.assessed_on)
    out.push(`${FIELD_LABELS.expires_on}: the date can't be before the assessed-on date.`);
  return out.length ? ['Some details need fixing.', ...out] : [];
}
/** The fields a saved assessment still needs before it can be validated, by label; none when it has them all. */
export function validationGaps(f: AssessmentFields, today: string): string[] {
  return FOR_VALIDATION.filter((k) => blank(f, k) || (k === 'expires_on' && !!f.expires_on && f.expires_on < today)).map((k) =>
    k === 'expires_on' && f.expires_on ? FIELD_LABELS[k] + ' (today or later)' : FIELD_LABELS[k],
  );
}
/**
 * An older assessment's recorder, as the server reads it: the actor of the latest edit that changed a field. The history
 * comes newest first, so the first such row in the rows read so far is the latest one.
 */
export function recorderFromHistory(items: readonly PreparednessHistoryItem[]): string | null {
  const edits = items.filter((h) => /^edit:[^:]/.test(h.reason)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return edits[0]?.actor_user_id ?? null;
}
type Snapshot = Partial<Pick<LiveAssessment, 'validation' | 'publication' | 'actions'>>;
const snapshot = (v: unknown): Snapshot | null => (v && typeof v === 'object' ? (v as Snapshot) : null);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
const VALIDATION_WORDS: Record<string, string> = {
  validated: 'validated',
  pending: 'marked validation pending',
  draft: 'marked validation as draft',
};
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A `validate:<state>` row's state, or null for any other row. */
const validatedAs = (h: PreparednessHistoryItem) => /^validate:([a-z_]+)$/.exec(h.reason)?.[1] ?? null;
/**
 * Bug 5 (E2E 10 Dec 2026): a history row in plain words, never its raw reason. The server writes `publish`, `withdraw`,
 * `validate:<state>` for a validation change with no evidence edit, and `edit:<changed fields>:reopened:<checks reopened>`
 * (routes.ts `editAssessment`). A save that changed no field is `edit::reopened:` (planning checks; a validation too on
 * rows written before 10 Dec 2026), so what it did is read from the row's before and after.
 */
export function historyWhat(h: PreparednessHistoryItem): string {
  if (h.reason === 'publish') return 'Published to residents';
  if (h.reason === 'withdraw') return 'Withdrew the publication';
  const state = validatedAs(h);
  if (state) {
    const source = snapshot(h.after)?.validation?.source;
    return capital(VALIDATION_WORDS[state] ?? lower(plainKey(state))) + (source ? ` (source: ${source})` : '');
  }
  const m = /^edit:([^:]*):reopened:(.*)$/.exec(h.reason);
  if (!m) return plainKey(h.reason);
  const fields = m[1].split(',').filter(Boolean);
  const reopened = m[2].split(',').filter(Boolean);
  const before = snapshot(h.before),
    after = snapshot(h.after);
  const parts: string[] = [];
  if (fields.length) {
    const label = (k: string) => (FIELD_LABELS as Partial<Record<string, string>>)[k] ?? plainKey(k);
    parts.push('edited ' + listed(fields.map((k) => lower(label(k)))));
    if (reopened.length) parts.push('reopened checks: ' + reopened.map(plainKey).join(', '));
    if (before?.validation?.state === 'validated') parts.push('validation cleared');
    if (before?.publication && !after?.publication) parts.push('publication taken down');
  } else {
    const checks = (after?.actions ?? []).filter((a) => {
      const was = before?.actions?.find((b) => b.id === a.id);
      return !was || was.owner !== a.owner || was.evidence !== a.evidence || was.status !== a.status;
    });
    if (checks.length)
      parts.push('updated planning checks: ' + checks.map((a) => `${plainKey(a.domain)} (${lower(plainKey(a.status))})`).join(', '));
    const v = after?.validation,
      was = before?.validation;
    if (v && (!was || was.state !== v.state || was.source !== v.source || was.at !== v.at))
      parts.push((VALIDATION_WORDS[v.state] ?? lower(plainKey(v.state))) + (v.source ? ` (source: ${v.source})` : ''));
    if (!parts.length) parts.push('saved planning checks or validation');
  }
  const line = parts.join('; ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
/** Who acted on a history row (or on the assessment's own validation, which has the user id only). */
export interface HistoryActor {
  actor_user_id: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
}
/**
 * Who did it: "by MDRRMO Staff 2 (Municipal Disaster Risk Reduction and Management Officer)" from the row's name and role.
 * Rows recorded before 10 Dec 2026 have neither, so they read "by you" for the signed-in person and "by a staff member"
 * for anyone else; a row with no actor at all was the system's.
 */
export function historyWho(h: HistoryActor, me: string | null): string {
  const name = h.actor_name?.trim(),
    role = h.actor_role?.trim();
  if (name) return 'by ' + name + (role && role !== name ? ` (${role})` : '');
  if (!h.actor_user_id) return 'by the system';
  return h.actor_user_id === me ? 'by you' : 'by a staff member';
}
/**
 * A history row as one line: "Validated by <name> (<role>) · source: …", "Published to residents by <name>", or what an
 * edit changed, then " · by <name>".
 */
export function historyLine(h: PreparednessHistoryItem, me: string | null): string {
  const who = historyWho(h, me),
    state = validatedAs(h);
  if (state) {
    const source = snapshot(h.after)?.validation?.source;
    return `${capital(VALIDATION_WORDS[state] ?? lower(plainKey(state)))} ${who}${source ? ' · source: ' + source : ''}`;
  }
  if (h.reason === 'publish' || h.reason === 'withdraw') return `${historyWhat(h)} ${who}`;
  return `${historyWhat(h)} · ${who}`;
}
/**
 * Who made the assessment's current validation: the newest `validate:` row by the same user names them; an older
 * validation, recorded as `edit::reopened:`, falls back to the user id alone.
 */
export function validationWho(
  validation: { actor_user_id: string | null },
  history: readonly PreparednessHistoryItem[],
  me: string | null,
): string {
  const row = history.find((h) => !!validatedAs(h) && h.actor_user_id === validation.actor_user_id && !!h.actor_name);
  return historyWho(row ?? { actor_user_id: validation.actor_user_id }, me);
}
export function preparednessError(e: unknown, labels?: FieldLabels) {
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
      INDEPENDENT_VALIDATION_REQUIRED:
        'Another staff member must validate this assessment: not the person who recorded the evidence, and signed in with their own account, not viewing as someone else.',
    };
    if (copy[e.code]) return copy[e.code];
  }
  return describeError(e, labels);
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
    return this.api.get<{ items: PreparednessHistoryItem[]; next_cursor: string | null }>(this.path(id) + '/history', {
      query: { limit: 20, cursor },
    });
  }
  /** The signed-in user (`GET /auth/me`): the real person, also while viewing as someone. Their id is what the assessment's
   *  `recorded_by_user_id` and the history's `actor_user_id` hold. */
  identity(signal?: AbortSignal) {
    return this.api.get<{ user: { id: string } | null }>('/auth/me', { signal });
  }
}
