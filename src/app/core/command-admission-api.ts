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
 * An admission this person recorded in this browser, so the incident's admission step can offer it as a choice: the
 * server has no list of a person's own arrivals and transfers. Only where and when is kept, never names; the server
 * checks the reference again when it is used.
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
  incident_event: { id: string; version: number; label: string } | null;
  link: AdmissionLink | null;
  preview: AdmissionPreview | null;
  authority: { can_confirm: boolean; confirm_reason: string | null; can_mdrrmo_review: boolean; review_reason: string | null };
  canonical_trip: { reference: string; incident_id: string | null } | null;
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
  confirm(id: string, body: CommandKey & AdmissionConfirmation) {
    return this.api.post<CommandBundle>(this.path(id), body, { retryUnauthorized: false });
  }
}
