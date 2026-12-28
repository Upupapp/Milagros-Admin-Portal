import type { OverviewSource, OverviewCentres, OverviewStock, OverviewAdvisories } from './command-overview';
import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { EventStatus } from './disaster-states';
export type CommandPhase = 'received' | 'validated' | 'dispatched' | 'responding' | 'closure_review' | 'closed' | 'legacy_closed';
export type CommandSeverity = 'critical' | 'high' | 'moderate' | 'low' | 'unknown';
export interface CommandLocation {
  mode: 'manual' | 'device_approximate' | 'denied' | 'unavailable';
  description: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  observed_at: string | null;
}
export interface CommandFields {
  type: 'sos' | 'rescue' | 'flood' | 'fire' | 'landslide' | 'medical' | 'road' | 'other';
  title: string;
  reported_urgency: CommandSeverity;
  description: string;
  people: number | null;
  households: number | null;
  location: CommandLocation;
  relation: { kind: 'none' | 'family' | 'household'; reported_id: string; source: string };
  evidence_ids: string[];
}
export interface CommandNeed {
  capability: 'rescue' | 'medical' | 'transport' | 'fire' | 'assessment' | 'communications' | 'general';
  quantity: number;
  unit: 'persons' | 'units';
}
export interface CommandTriage {
  decision: 'validate' | 'needs_information' | 'duplicate' | 'not_actionable';
  severity: CommandSeverity;
  source: string;
  notes: string;
  location_reviewed: boolean;
  source_checked: boolean;
  needs_reviewed: boolean;
  duplicates_checked: boolean;
  duplicate_of: string | null;
  requirements: CommandNeed[];
}
export interface CommandStamp {
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
}
export interface CommandRow {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface ArrivalPlace {
  place: string;
  people: number;
}
export interface CommandClosure {
  outcome: 'resolved' | 'referred' | 'unable_to_complete';
  summary: string;
  people: number | null;
  evidence_ids: string[];
  exception: string;
  handoff_required: boolean;
  no_handoff_reason: string;
  followup_owner_person_id: string | null;
  followup: string;
  response_revision: number;
  proposed_by_user_id: string;
  proposed_at: string;
  admission_revision?: number | null;
  /** Where the people the team took are now, in place of one center's check-in (S8, 26 Dec 2026). */
  arrival_places?: ArrivalPlace[];
}
export interface CommandCase extends CommandRow {
  incident_id: string;
  ref: string;
  owner_user_id: string | null;
  office_id: string;
  barangay_id: string;
  barangay: string;
  event_id: string | null;
  intake: CommandFields;
  assessment: CommandFields;
  reporter: string;
  intake_source: string;
  phase: CommandPhase;
  legacy_origin: { status: string; normalized_photo: boolean } | null;
  content_revision: number;
  verified_revision: number | null;
  triage: (CommandTriage & CommandStamp) | null;
  response_revision: number;
  evacuees_transported: boolean;
  response_evidence_ids: string[];
  last_response: { action: string; people: number | null; notes: string; occurred_at: string } | null;
  active_assignment_id: string | null;
  current_handoff_id: string | null;
  receiving_status: 'not_requested' | 'pending' | 'acknowledged' | 'review_needed';
  closure: CommandClosure | null;
  retained_evidence_ids: string[];
  /** The resident's tracking, oldest first. `kind`: which team update a line is ("en_route", "arrived"); absent on other lines. */
  public_updates: { phase: CommandPhase; message: string; occurred_at: string; recorded_at: string; kind?: string }[];
  /**
   * When staff first opened the report while it was Submitted, as the resident's app shows it; null when nobody has. Left
   * out for a report no resident has in the app, and by an older server.
   */
  seen_at?: string | null;
}
export interface CommandEvidence {
  id: string;
  mime: string;
  size: number;
  sha256: string;
  available: boolean;
  original_name: string | null;
  representation: 'original' | 'legacy_normalized_copy';
}
export interface CommandBundle {
  incident: CommandCase;
  evidence: CommandEvidence[];
  evidence_digest: string;
  dependencies: { centre_admission: 'unavailable'; relief: 'unavailable'; alerts: 'unavailable' };
}
export interface CommandReadiness {
  state: 'available' | 'unavailable' | 'maintenance';
  source: string;
  checked_at: string;
  expires_at: string;
  roster_checked: boolean;
  equipment_checked: boolean;
  comms_checked: boolean;
}
export interface CommandResourceFields {
  name: string;
  kind: 'team' | 'vehicle' | 'equipment';
  office_id: string;
  barangay_ids: string[];
  lead_person_id: string;
  member_person_ids: string[];
  quantity: number;
  capabilities: CommandNeed[];
  notes: string;
}
export interface CommandResource extends CommandRow, CommandResourceFields {
  reserved_quantity: number;
  readiness: (CommandReadiness & CommandStamp) | null;
  readiness_fingerprint: string | null;
}
export interface CommandResourceBundle {
  resource: CommandResource;
  readiness_current: boolean;
  reason: string | null;
  available_quantity: number;
  /** Incidents this resource, or one of its responders, is deployed on now (backend E2E 10 Dec 2026; absent before it). */
  allocated_to?: { incident_id: string; reference: string | null; unit_reserved: boolean; responder_person_ids: string[] }[];
}
export interface CommandAssignment extends CommandRow {
  incident_id: string;
  office_id: string;
  resources: { resource_id: string; quantity: number; snapshot: CommandResource }[];
  /** Teams sent outside their usual barangays, with why (S2.39; absent on an older server). */
  outside_area?: { resource_id: string; reason: string }[];
  person_ids: string[];
  lead_person_id: string;
  instructions: string;
  proposed_destination: string;
  allocated_by_user_id: string;
  acting_person_id: string;
  state: 'active' | 'released';
  release_reason: string | null;
  released_at: string | null;
  released_by_user_id: string | null;
}
export interface CommandHandoff extends CommandRow {
  incident_id: string;
  event_id: string | null;
  destination_office_id: string;
  barangay_id: string;
  receiver_user_id: string;
  receiver_person_id: string;
  response_revision: number;
  summary: string;
  reference: string;
  state: 'pending' | 'acknowledged';
  acknowledged_at: string | null;
  acknowledged_by_user_id: string | null;
  /**
   * Live test E2.38 (24 Dec 2026): who sent the handoff, the incident's office then, and the office it is for, by name.
   * Absent on an older server; null when the server can't tell (an older handoff).
   */
  sender_name?: string | null;
  sender_office_name?: string | null;
  destination_office_name?: string | null;
}
export interface CommandHistory extends CommandRow {
  incident_id: string;
  actor_user_id: string;
  acting_person_id: string;
  occurred_at: string;
  recorded_at: string;
  action: string;
  source: string;
  snapshot: CommandCase;
}
/** A disaster in the incident pickers (`GET /staff/command-events`). */
export interface CommandEvent extends EventStatus {
  id: string;
  version: number;
  name: string;
  started_on: string;
}
export interface CommandPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface CommandPolicy {
  citizen: { count: number; per_file_bytes: number; total_bytes: number; mimes: string[] };
  staff: { count: number; per_file_bytes: number; total_bytes: number; mimes: string[] };
  /** `per_file_bytes`: a video's own size limit (Kim, 28 Dec 2026); an older server has one limit for every file. */
  video: { per_file_bytes?: number; max_seconds: number; max_pixels: number; codec: string; decoder: string };
  originals: string;
  malware_scan: string;
}
/** The most bytes staff proof of this type can have. */
export const proofLimit = (p: CommandPolicy, type: string): number =>
  (type.startsWith('video/') ? p.video?.per_file_bytes : undefined) ?? p.staff.per_file_bytes;
export interface CommandContext {
  person_id: string;
  offices: { id: string; name: string }[];
  barangays: { id: string; name: string }[];
  event_ids: string[] | null;
  server_time: string;
  media: CommandPolicy;
}
export interface CommandOverview {
  contract?: 'command-operational-overview-v1';
  checked_at?: string;
  active_incidents?: number | null;
  affected_barangays?: number | null;
  command_counts_complete?: boolean;
  command_counts_reasons?: string[];
  phases: Record<string, number>;
  scope: { office_ids: string[] | null; barangay_ids: string[]; event_ids: string[] | null };
  resources: Record<
    string,
    {
      records: number;
      total_units: number;
      allocated_units: number;
      available_units: number;
      unavailable_units: number;
      unknown_units: number;
    }
  > | null;
  centres: OverviewSource<OverviewCentres> | null;
  stock: OverviewSource<OverviewStock> | null;
  advisory_coverage: OverviewSource<OverviewAdvisories> | null;
  dependencies: string[];
}
export interface CommandKey {
  client_uuid: string;
  expected_version: number;
}
export interface CommandUploaded {
  id: string;
  mime: string;
  size: number;
  sha256: string;
  original_name: string | null;
  scan_status: string;
  attached: boolean;
}
export const emptyCommandFields = (): CommandFields => ({
  type: 'other',
  title: '',
  // Owner (16 Dec 2026): no "Not sure"; a new report starts at Moderate.
  reported_urgency: 'moderate',
  description: '',
  people: null,
  households: null,
  location: { mode: 'manual', description: '', lat: null, lng: null, accuracy_m: null, observed_at: null },
  relation: { kind: 'none', reported_id: '', source: '' },
  evidence_ids: [],
});
export const emptyCommandTriage = (): CommandTriage => ({
  decision: 'needs_information',
  severity: 'unknown',
  source: '',
  notes: '',
  location_reviewed: false,
  source_checked: false,
  needs_reviewed: false,
  duplicates_checked: false,
  duplicate_of: null,
  requirements: [],
});
/**
 * UI review FE-02 / backend BE-01: what the server kept for one of the signed-in person's own commands, looked up by its
 * client_uuid. Not found is an ordinary 200 reply, so it is never confused with a missing route.
 */
export type CommandResultLookup =
  { found: true; result_kind: 'case' | 'resource'; result_id: string; incident_id: string | null; created_at: string } | { found: false };
@Injectable({ providedIn: 'root' })
export class CommandApi {
  private api = inject(ApiClient);
  private incident(id: string) {
    return '/staff/command-incidents/' + encodeURIComponent(id);
  }
  private resource(id: string) {
    return '/staff/command-resources/' + encodeURIComponent(id);
  }
  context(signal?: AbortSignal) {
    return this.api.get<CommandContext>('/staff/command-context', { signal });
  }
  /** Live test F4.1, FI-39 (24 Dec 2026): each disaster adds `state`, `open` and `ended_on` (absent on an older server). */
  events(cursor?: string, signal?: AbortSignal) {
    return this.api.get<CommandPage<CommandEvent>>('/staff/command-events', {
      query: { limit: 50, cursor },
      signal,
    });
  }
  /** Owner (17 Dec 2026): every staff person who can be on a team of this office, by name (GET /staff/command-people). */
  responders(office_id: string, signal?: AbortSignal) {
    return this.api.get<{ items: { person_id: string; name: string; role: string | null }[] }>('/staff/command-people', {
      query: { office_id },
      signal,
    });
  }
  person(id: string, office_id: string, signal?: AbortSignal) {
    return this.api.get<{ person_id: string; name: string }>('/staff/command-people/' + encodeURIComponent(id), {
      query: { office_id },
      signal,
    });
  }
  /**
   * The incident queue, oldest first. `open_only` (25 Dec 2026) leaves out the closed reports; an older server ignores it
   * and sends them too.
   */
  list(query: { phase?: CommandPhase; open_only?: 'true'; event_id?: string; cursor?: string; limit?: number }, signal?: AbortSignal) {
    return this.api.get<CommandPage<CommandCase>>('/staff/command-incidents', { query: { ...query, limit: query.limit ?? 25 }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<CommandBundle>(this.incident(id), { signal });
  }
  create(body: {
    client_uuid: string;
    event_id: string | null;
    barangay_id: string;
    office_id: string;
    reporter: string;
    source: 'hotline' | 'walk_in' | 'responder' | 'barangay' | 'other';
    data: CommandFields;
  }) {
    return this.api.post<CommandBundle>('/staff/command-incidents', body, { retryUnauthorized: false });
  }
  edit(id: string, body: CommandKey & { data: CommandFields; reason: string; event_id?: string | null }) {
    return this.api.patch<CommandBundle>(this.incident(id), body, { retryUnauthorized: false });
  }
  /** Sakuna step 6: link a report to a disaster, or unlink it with null, at any phase. Phase, triage, response and closure stay. */
  linkDisaster(id: string, body: CommandKey & { event_id: string | null; reason?: string }) {
    return this.api.post<CommandBundle>(this.incident(id) + '/disaster', body, { retryUnauthorized: false });
  }
  verify(id: string, body: CommandKey & { triage: CommandTriage }) {
    return this.api.post<CommandBundle>(this.incident(id) + '/verify', body, { retryUnauthorized: false });
  }
  dispatch(
    id: string,
    body: CommandKey & {
      /** `outside_area_reason`: why a team that doesn't serve the incident's barangay is sent there (S2.39). */
      resources: { resource_id: string; expected_version: number; quantity: number; outside_area_reason?: string }[];
      lead_person_id: string;
      instructions: string;
      suitability_attested: true;
      proposed_destination: string;
    },
  ) {
    return this.api.post<CommandBundle>(this.incident(id) + '/dispatch', body, { retryUnauthorized: false });
  }
  cancel(id: string, body: CommandKey & { reason: string; resource_versions: Record<string, number> }) {
    return this.api.post<CommandBundle>(this.incident(id) + '/cancel', body, { retryUnauthorized: false });
  }
  response(
    id: string,
    body: CommandKey & {
      action: 'en_route' | 'arrived' | 'assistance_started' | 'evacuees_transported' | 'escalation' | 'update';
      occurred_at: string;
      notes: string;
      people: number | null;
      evidence_ids: string[];
      public_message: string;
    },
  ) {
    return this.api.post<CommandBundle>(this.incident(id) + '/response', body, { retryUnauthorized: false });
  }
  closure(
    id: string,
    body: CommandKey & {
      closure: Omit<CommandClosure, 'response_revision' | 'proposed_by_user_id' | 'proposed_at'>;
      public_message: string;
      expected_admission_revision?: number;
    },
  ) {
    return this.api.post<CommandBundle>(this.incident(id) + '/closure', body, { retryUnauthorized: false });
  }
  review(
    id: string,
    body: CommandKey & {
      decision: 'approve' | 'return' | 'reopen';
      reason: string;
      evidence_attested: boolean;
      evidence_digest?: string;
      public_message: string;
      expected_admission_revision?: number;
      admission_review_attested?: boolean;
      arrival_places_attested?: boolean;
    },
  ) {
    return this.api.post<CommandBundle>(this.incident(id) + '/review', body, { retryUnauthorized: false });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<CommandPage<CommandHistory>>(this.incident(id) + '/history', { query: { limit: 50, cursor }, signal });
  }
  assignments(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<CommandPage<CommandAssignment>>(this.incident(id) + '/assignments', { query: { limit: 25, cursor }, signal });
  }
  relation(id: string, signal?: AbortSignal) {
    return this.api.get<{
      state: 'none' | 'unavailable' | 'scope_mismatch' | 'resolved';
      canonical_id: string | null;
      verification: 'not_established';
    }>(this.incident(id) + '/relation', { signal });
  }
  /**
   * The resources serving a barangay. `area: 'other'` (Sakuna live test S2.39, 25 Dec 2026): those in the person's offices
   * that do not serve it, for a dispatch outside their barangays. An older server ignores `area` and lists the serving
   * ones, so a caller tells the two apart by the rows' barangays.
   */
  resources(barangay_id: string, cursor?: string, signal?: AbortSignal, area?: 'other') {
    return this.api.get<CommandPage<CommandResourceBundle>>('/staff/command-resources', {
      query: { barangay_id, cursor, limit: 25, ...(area ? { area } : {}) },
      signal,
    });
  }
  getResource(id: string, signal?: AbortSignal) {
    return this.api.get<CommandResourceBundle>(this.resource(id), { signal });
  }
  createResource(body: CommandResourceFields & { client_uuid: string }) {
    return this.api.post<CommandResource>('/staff/command-resources', body, { retryUnauthorized: false });
  }
  editResource(id: string, body: CommandKey & { data: CommandResourceFields }) {
    return this.api.patch<CommandResource>(this.resource(id), body, { retryUnauthorized: false });
  }
  readiness(id: string, body: CommandKey & { readiness: CommandReadiness }) {
    return this.api.post<CommandResource>(this.resource(id) + '/readiness', body, { retryUnauthorized: false });
  }
  resourceHistory(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<
      CommandPage<
        CommandRow & {
          resource_id: string;
          actor_user_id: string;
          acting_person_id: string;
          recorded_at: string;
          /** "create", "save", "check", or "allocated:<assignment id>" / "released:<assignment id>". */
          action: string;
          snapshot: CommandResource;
          /** The incident an allocation or release was for, when the server sends it (requested of the backend, E2E 10 Dec 2026). */
          incident_id?: string | null;
          incident_ref?: string | null;
        }
      >
    >(this.resource(id) + '/history', { query: { limit: 25, cursor }, signal });
  }
  handoff(
    id: string,
    body: CommandKey & { destination_office_id: string; receiver_person_id: string; summary: string; reference: string },
  ) {
    return this.api.post<CommandBundle>(this.incident(id) + '/handoff', body, { retryUnauthorized: false });
  }
  getHandoff(id: string, signal?: AbortSignal) {
    return this.api.get<{ handoff: CommandHandoff | null; current: boolean }>(this.incident(id) + '/handoff', { signal });
  }
  receiving(cursor?: string, signal?: AbortSignal) {
    return this.api.get<CommandPage<CommandHandoff & { incident_version: number; incident_ref: string; current: boolean }>>(
      '/staff/command-receiving',
      { query: { limit: 25, cursor }, signal },
    );
  }
  acknowledge(id: string, body: CommandKey & { handoff_expected_version: number; acknowledgement: string }) {
    return this.api.post<{ handoff: CommandHandoff; incident_version: number }>('/staff/command-receiving/' + id + '/acknowledge', body, {
      retryUnauthorized: false,
    });
  }
  overview(signal?: AbortSignal) {
    return this.api.get<CommandOverview>('/staff/command-overview', { signal });
  }
  /** Whether an unconfirmed command was saved (BE-01). The server reads only the signed-in person's own commands. */
  commandResult(client_uuid: string, signal?: AbortSignal) {
    return this.api.get<CommandResultLookup>('/staff/command-commands/' + encodeURIComponent(client_uuid), { signal });
  }
  reporter(id: string) {
    return this.api.get<{ name: string; mobile: string | null }>('/staff/command-incidents/' + encodeURIComponent(id) + '/reporter');
  }
  legacy(cursor?: string, signal?: AbortSignal) {
    return this.api.get<
      CommandPage<{
        id: string;
        ref: string;
        version: number;
        status: string;
        barangay: string;
        title: string;
        command_review: 'not_established';
      }>
    >('/staff/command-legacy-incidents', { query: { limit: 25, cursor }, signal });
  }
  adopt(id: string, body: CommandKey & { office_id: string; event_id: string | null; reason: string }) {
    return this.api.post<CommandBundle>('/staff/command-legacy-incidents/' + id + '/adopt', body, { retryUnauthorized: false });
  }
  upload(file: File) {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.api.post<CommandUploaded>('/files', body, { query: { purpose: 'command_staff_evidence' }, retryUnauthorized: false });
  }
  metadata(id: string, signal?: AbortSignal) {
    return this.api.get<CommandUploaded>('/files/' + id, { signal });
  }
  raw(id: string, file: string, signal?: AbortSignal) {
    return this.api.getBlob(this.incident(id) + '/evidence/' + file + '/raw', { signal });
  }
  prepared(file: string, signal?: AbortSignal) {
    return this.api.getBlob('/command-evidence/' + file + '/raw', { signal });
  }
}
