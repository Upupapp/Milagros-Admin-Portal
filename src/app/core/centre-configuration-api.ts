import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { ConfigRoom, ConfigZone } from './centre-configuration';
export interface OContext {
  person_id: string;
  actions: string[];
  approval_available: false;
  operational_authority: 'unavailable';
  server_time: string;
}
export interface OPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface OCentre {
  id: string;
  name: string;
  barangay: string;
  profile_revision: number;
  configuration_id: string | null;
}
export interface OOffice {
  id: string;
  name: string;
}
export interface OProfile {
  name: string;
  barangay_id: string;
  address: string;
  reported_capacity: number | null;
  reported_status: string;
}
export interface OInventory {
  zones: ConfigZone[];
  rooms: ConfigRoom[];
}
export interface OEFields {
  kind: 'capacity' | 'assessment' | 'service';
  withdrawn: boolean;
  subject: string;
  claimed_assessor: string;
  qualification_source: string;
  status: 'Not assessed' | 'Ready' | 'Being set up' | 'Attention' | 'Unavailable';
  room_id: string | null;
  limit: number | null;
  unit: 'people';
  source: string;
  source_revision: string;
  effective: string | null;
  expires: string | null;
  finding: string;
  action: string;
}
export interface OEvidence {
  id: string;
  version: number;
  kind: OEFields['kind'];
  withdrawn: boolean;
  status: OEFields['status'];
  room_id: string | null;
  limit: number | null;
  unit: 'people';
  recorded_at: string;
  authorization: 'unverified';
  bindings: { profile_revision: number; inventory_revision: number; policy_revision: number };
  private:
    | (Pick<
        OEFields,
        | 'subject'
        | 'claimed_assessor'
        | 'qualification_source'
        | 'source'
        | 'source_revision'
        | 'effective'
        | 'expires'
        | 'finding'
        | 'action'
      > & { recorded_by: string })
    | null;
  applicability: { approved: false; reasons: string[] };
}
export interface OPolicy {
  source: string;
  source_revision: string;
  context: string;
  requirements: string;
  proposed_roles: string[];
  proposed_approver_ids: string[];
  separation: 'unset' | 'proposed_separate' | 'proposed_same_author';
  proposed_receiving_office_ids: string[];
  effective: string | null;
  expires: string | null;
}
export interface OView {
  id: string;
  version: number;
  centre_id: string;
  profile_revision: number;
  profile_snapshot: OProfile;
  dependency_revision: number;
  inventory_revision: number;
  policy_revision: number;
  inventory: OInventory;
  evidence: OEvidence[];
  policy: (OPolicy & { proposed_receiving_offices: (OOffice & { version: number })[] }) | null;
  proposal_status: 'draft' | 'submitted' | 'withdrawn';
  private_fields: 'included' | 'withheld';
  current_profile: OProfile;
  current_configuration_version: number;
  current_dependency_revision: number;
  current_inventory_revision: number;
  current_policy_revision: number;
  current_profile_revision: number;
  profile_matches: boolean;
  server_time: string;
  freshness: 'server_rechecked';
  approval: { available: false; policy: 'unconfigured'; reasons: string[] };
  operational_authority: 'unavailable';
  usable_capacity: null;
  occupancy: null;
  reservations: null;
}
export interface OReceipt {
  client_uuid: string;
  configuration_id: string;
  centre_id: string;
  resource_kind: 'configuration' | 'evidence';
  resource_id: string;
  resource_version: number;
  configuration_version: number;
  dependency_revision: number;
  recorded_at: string;
}
export interface OHistory {
  id: string;
  action: string;
  actor_user_id: string | null;
  recorded_at: string;
  snapshot: OView;
}
export const emptyOE = (kind: OEFields['kind'] = 'capacity'): OEFields => ({
  kind,
  withdrawn: false,
  subject: '',
  claimed_assessor: '',
  qualification_source: '',
  status: 'Not assessed',
  room_id: null,
  limit: null,
  unit: 'people',
  source: '',
  source_revision: '',
  effective: null,
  expires: null,
  finding: '',
  action: '',
});
export const emptyOP = (): OPolicy => ({
  source: '',
  source_revision: '',
  context: '',
  requirements: '',
  proposed_roles: [],
  proposed_approver_ids: [],
  separation: 'unset',
  proposed_receiving_office_ids: [],
  effective: null,
  expires: null,
});
export type OKey = { client_uuid: string; expected_version: number; profile_revision: number };
@Injectable({ providedIn: 'root' })
export class CentreConfigurationApi {
  private api = inject(ApiClient);
  private root = '/staff/centre-configurations';
  identity(signal?: AbortSignal) {
    return this.api.get<{ user: { id: string } } | { user: null }>('/auth/me', { signal });
  }
  context(signal?: AbortSignal) {
    return this.api.get<OContext>('/staff/centre-configuration-context', { signal });
  }
  centres(cursor?: string, signal?: AbortSignal) {
    return this.api.get<OPage<OCentre>>('/staff/centre-configuration-centres', { query: { cursor }, signal });
  }
  offices(cursor?: string, signal?: AbortSignal) {
    return this.api.get<OPage<OOffice>>('/staff/centre-configuration-offices', { query: { cursor }, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.api.get<OView>(this.root + '/' + encodeURIComponent(id), { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.api.get<OPage<OHistory>>(this.root + '/' + encodeURIComponent(id) + '/history', { query: { cursor }, signal });
  }
  receipt(uuid: string, signal?: AbortSignal) {
    return this.api.get<OReceipt>('/staff/centre-configuration-commands/' + encodeURIComponent(uuid), { signal });
  }
  create(client_uuid: string, centre_id: string, profile_revision: number) {
    return this.api.post<OReceipt>(this.root, { client_uuid, centre_id, profile_revision });
  }
  change(
    id: string,
    kind: 'inventory' | 'policy' | 'submit' | 'withdraw' | 'rebind',
    key: OKey,
    payload: { inventory?: OInventory; policy?: OPolicy } = {},
  ) {
    return this.api.post<OReceipt>(this.root + '/' + encodeURIComponent(id) + '/' + kind, { ...key, ...payload });
  }
  evidence(id: string, key: OKey, fields: OEFields, evidence?: { id: string; configuration_version: number }) {
    return evidence
      ? this.api.put<OReceipt>(this.root + '/' + encodeURIComponent(id) + '/evidence/' + encodeURIComponent(evidence.id), {
          ...key,
          expected_configuration_version: evidence.configuration_version,
          fields,
        })
      : this.api.post<OReceipt>(this.root + '/' + encodeURIComponent(id) + '/evidence', { ...key, fields });
  }
}
export function configurationReason(code: string) {
  const labels: Record<string, string> = {
    source_authority_unverified: 'No one has checked the source yet',
    approval_policy_unset: 'No approval rules yet',
    approver_policy_unset: 'No one is set up to approve',
    separation_policy_unset: 'Not decided who reviews',
    assessment_authority_unverified: 'No one has checked the assessment yet',
    service_requirements_unset: 'Services needed aren’t set',
    inventory_unset: 'No rooms yet',
    proposed_policy_expiry_reached: 'The draft rules have expired',
    proposed_policy_effective_in_future: 'The draft rules haven’t started yet',
    proposal_withdrawn: 'The setup was taken back from review',
    profile_revision_mismatch: 'The center’s profile changed since this was saved',
    inventory_revision_mismatch: 'The rooms changed since this evidence was saved',
    policy_revision_mismatch: 'The draft rules changed since this evidence was saved',
    room_archived: 'A room it covers is archived',
    proposed_effective_in_future: 'The evidence hasn’t taken effect yet',
    proposed_expiry_reached: 'The evidence has expired',
    source_validity_unset: 'No dates for when the source is valid',
    evidence_withdrawn: 'The evidence was withdrawn',
  };
  return labels[code] ?? 'Something else still needs checking';
}

/**
 * The four setup parts the design shows (owner, 15 Dec 2026: services are kept in the center's profile, so Service gaps is
 * no longer a setup part), from the center's configuration.
 */
export const SETUP_PART_COUNT = 4;
export function setupParts(v: OView | null): boolean[] {
  if (!v) return [false, false, false, false];
  const has = (k: string) => v.evidence.some((e) => e.kind === k && !e.withdrawn);
  return [v.inventory.rooms.length > 0, has('capacity'), has('assessment'), !!v.policy];
}
