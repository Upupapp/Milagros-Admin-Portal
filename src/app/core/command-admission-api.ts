import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { CommandBundle, CommandKey } from './command-api';

/** Prospective S03 adapter. A missing endpoint is unavailable, never a local success. */
export type AdmissionSource = 'S06-ARRIVAL-1' | 'S06-TRANSFER-1';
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
