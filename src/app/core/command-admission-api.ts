import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { CommandBundle, CommandKey } from './command-api';
import { load, save } from './persist';

/** Prospective S03 adapter. A missing endpoint is unavailable, never a local success. */
export type AdmissionSource = 'S06-ARRIVAL-1' | 'S06-TRANSFER-1';

/**
 * Live test E2.26 (24 Dec 2026): the reference a check-in or a destination receipt gives, which the incident's admission
 * step asks for. The server looks it up as the signed-in person's own arrival or transfer command (its client uuid).
 */
export function admissionReference(kind: 'arrival' | 'transfer', uuid: string) {
  return (kind === 'arrival' ? 'ARRIVAL:' : 'TRANSFER:') + uuid;
}
/** Reads ARRIVAL:/TRANSFER: references, and the older coded ones; anything else is null. */
export function parseAdmissionReference(value: string) {
  const match = /^(S06-ARRIVAL-1|S06-TRANSFER-1|ARRIVAL|TRANSFER):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
    value.trim(),
  );
  return match
    ? {
        source_contract: (/ARRIVAL/i.test(match[1]) ? 'S06-ARRIVAL-1' : 'S06-TRANSFER-1') as AdmissionSource,
        original_command_uuid: match[2].toLowerCase(),
      }
    : null;
}
/**
 * An admission this person recorded in this browser, so the incident's admission step can offer it as a choice when the
 * server can't list them (an older server without GET .../admission/sources, S3.18). Only where and when is kept, never
 * names; the server checks the reference again when it is used.
 */
export interface RecentAdmission {
  reference: string;
  kind: 'arrival' | 'transfer';
  recorded_at: string;
  centre_label: string;
  room_label: string;
  people: number;
}
const RECENT_KEPT = 8;
const recentKey = (personId: string) => 'admission-references.' + personId;
export function recentAdmissions(personId: string | null | undefined): RecentAdmission[] {
  if (!personId) return [];
  const list = load<unknown>(recentKey(personId), []);
  return Array.isArray(list)
    ? list.filter(
        (r): r is RecentAdmission =>
          !!r &&
          typeof r === 'object' &&
          typeof r.reference === 'string' &&
          !!parseAdmissionReference(r.reference) &&
          (r.kind === 'arrival' || r.kind === 'transfer') &&
          typeof r.recorded_at === 'string' &&
          !Number.isNaN(Date.parse(r.recorded_at)) &&
          typeof r.centre_label === 'string' &&
          typeof r.room_label === 'string' &&
          Number.isSafeInteger(r.people),
      )
    : [];
}
/** Keeps the newest few, one row per reference. */
export function rememberAdmission(personId: string | null | undefined, entry: RecentAdmission) {
  if (!personId || !parseAdmissionReference(entry.reference)) return;
  const rest = recentAdmissions(personId).filter((r) => r.reference !== entry.reference);
  save(recentKey(personId), [entry, ...rest].slice(0, RECENT_KEPT));
}
export interface TransportAnchor {
  history_id: string;
  response_revision: number;
  people: number;
  occurred_at: string;
  recorded_at: string;
  event: { id: string; version: number; label: string } | null;
}
export interface AdmissionMember {
  member_id: string;
  display_name: string;
}
export interface AdmissionMovement {
  availability: 'available' | 'unavailable';
  as_of: string | null;
  members: {
    member_id: string;
    state: 'present' | 'in_transit' | 'departed' | 'unknown';
    centre_label: string | null;
    room_label: string | null;
  }[];
}
export interface AdmissionSourceSummary {
  contract: AdmissionSource;
  kind: 'arrive' | 'receive';
  original_command_uuid: string;
  recorded_at: string;
  centre_label: string;
  room_label: string;
  recorder_label: string;
}
export interface AdmissionPreview {
  source: AdmissionSourceSummary;
  family_id: string;
  aggregate_id: string;
  family_reference: string;
  members: AdmissionMember[];
  current: AdmissionMovement;
}
export interface AdmissionLink {
  id: string;
  revision: number;
  transport_history_id: string;
  selected_count: number;
  family_reference: string;
  members: AdmissionMember[];
  source: AdmissionSourceSummary;
  event: { id: string; version: number; label: string } | null;
  event_association_source: string;
  confirmed_by_label: string;
  confirmed_at: string;
  supersedes_revision: number | null;
  correction_reason: string | null;
  current: AdmissionMovement;
  mdrrmo_review: { by_label: string; recorded_at: string; link_revision: number } | null;
}
export interface AdmissionContext {
  contract: 'S03-TRANSPORT-ADMISSION-1';
  mode: 'current_link' | 'source_preview';
  case_version: number;
  checked_at: string;
  state: 'not_transported' | 'pending' | 'partial' | 'confirmed' | 'review_needed' | 'unavailable';
  reason: string | null;
  anchors: TransportAnchor[];
  link_revision: number;
  /** True from the server version on that takes the places people were taken to; an older one leaves it out. */
  by_places?: boolean;
  incident_event: { id: string; version: number; label: string } | null;
  link: AdmissionLink | null;
  preview: AdmissionPreview | null;
  authority: {
    can_confirm: boolean;
    confirm_reason: string | null;
    can_mdrrmo_review: boolean;
    review_reason: string | null;
    /** Sakuna live test S3.19 (25 Dec 2026): every reason this person can't approve the closure; absent on an older server. */
    review?: AdmissionReviewAuthority;
  };
  canonical_trip: { reference: string; incident_id: string | null } | null;
}
export type AdmissionReviewReason =
  | 'ACTUAL_MDRRMO_REVIEWER_REQUIRED'
  | 'MISSING_ACTION'
  | 'COMMAND_SCOPE_REQUIRED'
  | 'MDRRMO_ASSIGNMENT_REQUIRED'
  | 'MDRRMO_ASSIGNMENT_SUPER_ADMIN'
  | 'INDEPENDENT_ADMISSION_REVIEW_REQUIRED'
  | 'INDEPENDENT_CLOSURE_REVIEW_REQUIRED';
/** Whether this person may approve the closure of a transport, and why not; known before anything is filled in. */
export interface AdmissionReviewAuthority {
  allowed: boolean;
  reasons: AdmissionReviewReason[];
  /** The MDRRMO office in their Command & response office assignment; `can_assign`: they can give it to someone else. */
  mdrrmo_assignment: { held: boolean; office_id: string | null; can_assign: boolean };
}
const REVIEW_REASON_WORDS: Record<AdmissionReviewReason, string> = {
  ACTUAL_MDRRMO_REVIEWER_REQUIRED: 'You are viewing as someone else. Approving needs your own account.',
  MISSING_ACTION: 'Your role can’t close incidents on Command & response.',
  COMMAND_SCOPE_REQUIRED: 'This report is outside your offices, disasters or barangays.',
  MDRRMO_ASSIGNMENT_REQUIRED: 'MDRRMO isn’t one of your offices for Command & response.',
  MDRRMO_ASSIGNMENT_SUPER_ADMIN: 'A Super Admin can’t hold the MDRRMO assignment, so an MDRRMO officer approves it.',
  INDEPENDENT_ADMISSION_REVIEW_REQUIRED: 'You recorded the center admission, so someone else approves it.',
  INDEPENDENT_CLOSURE_REVIEW_REQUIRED: 'You proposed this closure, so someone else approves it.',
};
/** Why this person can't approve the closure of a transport, in everyday words. */
export function reviewReasonWords(reason: AdmissionReviewReason): string {
  return REVIEW_REASON_WORDS[reason] ?? 'You can’t approve this closure.';
}
/** The reasons that a person can fix by being given the MDRRMO office assignment (or that ask for someone who has it). */
export const ASSIGNMENT_REASONS: AdmissionReviewReason[] = ['MDRRMO_ASSIGNMENT_REQUIRED', 'MDRRMO_ASSIGNMENT_SUPER_ADMIN'];
/** What the newer server also lists: the closure isn't sent yet, or its check-in isn't settled. Nothing about the person. */
export const CLOSURE_STAGE_REASONS: readonly string[] = [
  'CLOSURE_PROPOSAL_REQUIRED',
  'CENTRE_ADMISSION_DEPENDENCY_UNAVAILABLE',
  'ADMISSION_REVIEW_REQUIRED',
];
/**
 * Sakuna live test S3.18 (25 Dec 2026): the person's own check-ins and transfer arrivals since the incident's trip, read
 * from the server (GET .../admission/sources), so the closure picks one on any computer. Only the actual recorder's.
 */
export interface AdmissionSourceItem {
  contract: AdmissionSource;
  kind: 'arrive' | 'receive';
  original_command_uuid: string;
  /** ARRIVAL:<uuid> or TRANSFER:<uuid>, as the check-in card shows it. */
  reference: string;
  recorded_at: string;
  centre_label: string;
  room_label: string;
  family_reference: string;
  selected_count: number;
  usable: boolean;
  reason: 'FEWER_THAN_TRANSPORTED' | 'LINKED_TO_ANOTHER_TRIP' | null;
  linked_here: boolean;
}
export interface AdmissionSources {
  contract: 'S03-TRANSPORT-ADMISSION-1';
  checked_at: string;
  transport: { history_id: string; people: number; occurred_at: string } | null;
  items: AdmissionSourceItem[];
  /** False when more than 50 of one kind were recorded since the trip (the newest 50 are listed). */
  complete: boolean;
}
export interface AdmissionConfirmation {
  expected_link_revision: number;
  transport_history_id: string;
  family_id: string;
  aggregate_id: string;
  member_ids: string[];
  source_contract: AdmissionSource;
  original_command_uuid: string;
  event_association_source: string;
  correction_reason: string;
  selection_attested: true;
}
export interface AdmissionReviewState {
  revision: number;
  ready: boolean;
  can_review: boolean;
  /** The closure may name the places in place of a check-in (S8). */
  by_places?: boolean;
  /** Why this person can't approve, when the server says (S3.19). */
  review?: AdmissionReviewAuthority | null;
}
export interface AdmissionCommand {
  kind: 'admission';
  action: 'Respond';
  payload: AdmissionConfirmation;
  submit: (key: CommandKey) => Promise<CommandBundle>;
}
@Injectable({ providedIn: 'root' })
export class CommandAdmissionApi {
  private api = inject(ApiClient);
  private path(id: string) {
    return '/staff/command-incidents/' + id + '/admission';
  }
  get(id: string, preview?: { source_contract: AdmissionSource; original_command_uuid: string }, signal?: AbortSignal) {
    return this.api.get<AdmissionContext>(this.path(id), { query: preview ? { mode: 'source_preview', ...preview } : undefined, signal });
  }
  /** S3.18: the person's own arrivals and receipts that could support this incident's trip. 404 on an older server. */
  sources(id: string, signal?: AbortSignal) {
    return this.api.get<AdmissionSources>(this.path(id) + '/sources', { signal });
  }
  confirm(id: string, body: CommandKey & AdmissionConfirmation) {
    return this.api.post<CommandBundle>(this.path(id), body, { retryUnauthorized: false });
  }
}
