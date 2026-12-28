import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import type { StaffMe } from './access';

/** S05 declarations and operation-specific availability. Approval alone never records an arrival. */
export type RPhysicalExecution = 'unavailable' | 'arrival_only';
export function isReadinessPhysicalExecution(value: unknown): value is RPhysicalExecution {
  return value === 'unavailable' || value === 'arrival_only';
}
export type RFact = 'unknown' | 'yes' | 'no';
export type RNeed = 'unknown' | 'none' | 'required';
export interface RRow {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface RActor {
  user_id: string;
  person_id: string;
  viewing_as: boolean;
}
export interface RPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface RCentre {
  id: string;
  name: string;
  barangay: string;
  profile_revision: number;
}
export interface RContext {
  contract: 'S05-READINESS-1';
  actor: RActor;
  actions: string[];
  mdrrmo_office: { id: string; version: number; name: string } | null;
  physical_execution: RPhysicalExecution;
  server_time: string;
}
export interface RAssignment extends RRow {
  centre_id: string;
  person_id: string;
  manager: boolean;
  mdrrmo: boolean;
  mdrrmo_office_id: string | null;
}
export interface RTotals {
  present: number;
  present_families: number;
  reserved: number;
  reserved_families: number;
}
export interface RCounts extends RTotals {
  rooms: (RTotals & { room_id: string })[];
}
export interface RPerson {
  member_id: string;
  family_id: string;
  aggregate_id: string;
  room_id: string;
  label: string;
  barangay_id: string;
  identity_key: string;
  mobility: RNeed;
  medical: RNeed;
  assisted: RNeed;
}
export interface REvidence {
  id: string;
  version: number;
  kind: 'capacity' | 'assessment' | 'service';
  room_id: string | null;
  subject: string;
  status: 'Not assessed' | 'Ready' | 'Being set up' | 'Attention' | 'Unavailable';
  source: string;
  source_revision: string;
  effective: string | null;
  expires: string | null;
  withdrawn: boolean;
  bindings: { profile_revision: number; inventory_revision: number; policy_revision: number };
  authorization: 'unverified';
  current: boolean;
  reasons: string[];
}
export interface RBasis {
  centre_id: string;
  configuration_id: string;
  profile_revision: number;
  configuration_version: number;
  inventory_revision: number;
  dependency_revision: number;
  policy_revision: number;
  source_hash: string;
  membership_hash: string;
  needs_hash: string;
  population_hash: string;
  /** Who is in which room; an opening count saved with one is matched on it (server's counterMatches). */
  placement_hash?: string;
  basis_hash: string;
  counter_version: number;
  opening_generation: number;
  rooms: { room_id: string; zone_id: string; name: string }[];
  evidence: REvidence[];
  present: RPerson[];
  reservations: (RPerson & { transfer_id: string })[];
  scope_centre_ids: string[];
  scope_barangay_ids: string[];
  counts: RCounts;
  checked_at: string;
}
export interface RMaterial {
  source: string;
  source_revision: string;
  evidence: { id: string; version: number }[];
  effective: string;
  expires: string | null;
  centre_limit: number | null;
  ready: RFact;
  rooms: { room_id: string; limit: number | null; ready: RFact; accessible: RFact; medical: RFact; assisted: RFact }[];
  opening: {
    intent: 'establish' | 'preserve' | 'reconcile';
    source: string;
    remaining_present: number | null;
    remaining_reserved: number | null;
    basis_reviewed: boolean;
    non_overlap: boolean;
  };
}
export interface RSubmission {
  id: string;
  material_version: number;
  material_hash: string;
  basis_hash: string;
  preparer_user_id: string;
  preparer_person_id: string;
  assignment_id: string;
  assignment_version: number;
  recorded_at: string;
}
export interface RDecision {
  id: string;
  submission_id: string;
  kind: 'approved' | 'changes_requested';
  reason: string;
  actor_user_id: string;
  acting_person_id: string;
  assignment_id: string;
  assignment_version: number;
  material_version: number;
  source_hash: string;
  opening_generation: number;
  counter_version: number;
  recorded_at: string;
}
/** Private fields are deliberately nullable in current/history projections. */
export interface RDeclaration extends RRow {
  centre_id: string;
  material_version: number;
  material: RMaterial | null;
  material_basis: RBasis | null;
  state: 'draft' | 'submitted' | 'approved' | 'changes_requested';
  submission: RSubmission | null;
  decision: RDecision | null;
}
export interface RCounter extends RRow {
  centre_id: string;
  generation: number;
  population_hash: string;
  placement_hash?: string;
  counts: RCounts;
}
export interface RReceipt {
  namespace: 'S05-READINESS-1';
  client_uuid: string;
  kind: 'assignment' | 'material' | 'submit' | 'decision';
  centre_id: string;
  declaration_id: string | null;
  declaration_version: number;
  material_version: number;
  assignment_target: string | null;
  assignment_version: number;
  decision_id: string | null;
  opening_generation: number;
  counter_version: number;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
}
export interface FamilyInside {
  aggregate_id: string;
  family_id: string;
  family_name: string;
  /** The family's size, and who can still be checked in. Older servers omit both. */
  members?: number;
  not_checked_in?: string[];
}
/**
 * 28 Dec 2026: the approval check-in goes by, with its numbers as they count now. It stays in force while a newer version is
 * prepared, waits or was returned, and that version can only make it stricter. A changed profile or setup ends it, and so does
 * a version that said the center isn't ready.
 */
export interface RInForce {
  approved_at: string;
  /** The earlier of its own end and the newest version's. */
  expires: string | null;
  centre_limit: number | null;
  rooms: { room_id: string; name: string; limit: number | null; usable: boolean; accessible: RFact; medical: RFact; assisted: RFact }[];
}
export interface RView {
  contract: 'S05-READINESS-1';
  centre: { id: string; name: string; profile_revision: number; configuration_id: string | null };
  actor: RActor;
  assignment: RAssignment | null;
  capabilities: { prepare: boolean; submit: boolean; approve: boolean; view_private: boolean; view_history: boolean; assign: boolean };
  basis: RBasis | null;
  /** The families with someone inside, by name (backend, 16 Dec 2026); older servers omit it. */
  families_inside?: FamilyInside[];
  declaration: RDeclaration | null;
  counter: RCounter | null;
  /**
   * EC-3 (25 Dec 2026): whether what was sent can still be approved, as a newer server works it out; null when it can't
   * say. Older servers omit it.
   */
  submission_current?: boolean | null;
  /** 28 Dec 2026: null when no approval counts, or when this person isn't shown it. An older server omits it (`keepsApproval`). */
  in_force?: RInForce | null;
  /** What a version that isn't approved yet still lacks. It closes nothing, so it isn't one of `applicability.reasons`. */
  newer_reasons?: string[] | null;
  applicability: {
    available: boolean;
    reasons: string[];
    /**
     * S6 (decided 26 Dec 2026): people inside whose room can't give the help they need, or whose needs aren't recorded. They
     * stop nobody's check-in any more; an older server omits this and lists them in `reasons`.
     */
    attention?: string[];
    source_authority: 'unavailable' | 'approved_current';
    physical_execution: RPhysicalExecution;
  };
  server_time: string;
}
/**
 * Nobody approves their own work (owner): the person looking at this center is the one who sent it for approval, so
 * another approver decides it (final check, 25 Dec 2026). The older server accepts their own decision and the newer one
 * answers 403 READINESS_SELF_DECISION, so every page that offers the decision asks here first. Matched as the newer
 * server does: by the staff person, or by the account that is signed in.
 */
export function sentByThisPerson(v: Partial<Pick<RView, 'actor' | 'declaration'>> | null | undefined): boolean {
  const sent = v?.declaration?.submission,
    me = v?.actor;
  if (!sent || !me) return false;
  return (!!me.person_id && sent.preparer_person_id === me.person_id) || (!!me.user_id && sent.preparer_user_id === me.user_id);
}
/**
 * EC-3 (25 Dec 2026): the center changed after it was sent for approval (a family left, a need was saved, its setup or
 * profile changed), so the MDRRMO can't approve it as it was sent: it has to be sent again. A newer server says so
 * itself and is believed; otherwise what was sent is compared with the center as it is now. What isn't shown to this
 * person says nothing.
 */
export function sentChanged(
  v: Partial<Pick<RView, 'declaration' | 'basis' | 'applicability' | 'submission_current'>> | null | undefined,
): boolean {
  const d = v?.declaration;
  if (d?.state !== 'submitted') return false;
  if (typeof v?.submission_current === 'boolean') return !v.submission_current;
  if (!v?.basis) return !!v?.applicability?.reasons.includes('READINESS_SOURCE_CHANGED');
  const sent = d.submission?.basis_hash;
  return !!sent && !!v.basis.basis_hash && sent !== v.basis.basis_hash;
}
export interface ROutcome {
  original: RReceipt;
  current: RView;
}
export interface RHistory {
  id: string;
  action: string;
  recorded_at: string;
  actor_user_id: string | null;
  acting_person_id: string | null;
  snapshot: RDeclaration;
}
export interface RKey {
  client_uuid: string;
  expected_version: number;
}
export interface RSave extends RKey {
  expected_material_version: number;
  expected_basis_hash: string;
  material: RMaterial;
}
export interface RSubmit extends RKey {
  expected_material_version: number;
  expected_basis_hash: string;
}
export interface RDecide extends RSubmit {
  submission_id: string;
  decision: 'approved' | 'changes_requested';
  reason: string;
}
export interface RAssign extends RKey {
  manager: boolean;
  mdrrmo: boolean;
  mdrrmo_office_id: string | null;
}

/** Who sends a center for approval and who approves it, and, for someone who may choose them, who can be chosen. */
export interface RTeamMember {
  person_id: string;
  name: string;
  role: string;
  version: number;
  /** False: a family recorded here is outside their access, so they can neither send nor approve. */
  sees_inside: boolean;
  /** False: they lack what saving gives them (a manager Center configuration, an approver the notification bell). */
  has_access: boolean;
}
export interface RTeamCandidate {
  person_id: string;
  name: string;
  role: string;
  can_manage: boolean;
  can_approve: boolean;
  sees_inside: boolean;
  self: boolean;
}
export interface RTeam {
  managers: RTeamMember[];
  approvers: RTeamMember[];
  candidates: RTeamCandidate[];
  can_assign: boolean;
  revision: string;
}
export interface RTeamSave {
  client_uuid: string;
  expected_revision: string;
  manager_person_id: string | null;
  approver_person_id: string | null;
}
@Injectable({ providedIn: 'root' })
export class CentreReadinessApi {
  private client = inject(ApiClient);
  private root = '/staff/centre-readiness';
  private centre(id: string) {
    return this.root + '/' + encodeURIComponent(id);
  }
  identity(signal?: AbortSignal) {
    return this.client.get<StaffMe>('/staff/me', { signal });
  }
  async context(signal?: AbortSignal) {
    const context = await this.client.get<RContext>(this.root + '/context', { signal });
    if (!isReadinessPhysicalExecution(context.physical_execution))
      throw new ApiError(409, 'READINESS_VIEW_MISMATCH', 'Unsupported readiness operation availability.');
    return context;
  }
  centres(query = '', cursor?: string, signal?: AbortSignal) {
    return this.client.get<RPage<RCentre>>('/staff/centre-readiness-centres', {
      query: { limit: 20, query: query || undefined, cursor },
      signal,
    });
  }
  get(id: string, signal?: AbortSignal) {
    return this.client.get<RView>(this.centre(id), { signal });
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<RPage<RHistory>>(this.centre(id) + '/history', { query: { limit: 20, cursor }, signal });
  }
  receipt(uuid: string, signal?: AbortSignal) {
    return this.client.get<ROutcome>('/staff/centre-readiness-commands/' + encodeURIComponent(uuid), { signal });
  }
  save(id: string, body: RSave) {
    return this.client.post<ROutcome>(this.centre(id) + '/material', body, { retryUnauthorized: false });
  }
  submit(id: string, body: RSubmit) {
    return this.client.post<ROutcome>(this.centre(id) + '/submit', body, { retryUnauthorized: false });
  }
  decide(id: string, body: RDecide) {
    return this.client.post<ROutcome>(this.centre(id) + '/decisions', body, { retryUnauthorized: false });
  }
  team(id: string, signal?: AbortSignal) {
    return this.client.get<RTeam>(this.centre(id) + '/team', { signal });
  }
  setTeam(id: string, body: RTeamSave) {
    return this.client.put<RTeam>(this.centre(id) + '/team', body, { retryUnauthorized: false });
  }
  assign(id: string, personId: string, body: RAssign) {
    return this.client.post<ROutcome>(this.centre(id) + '/assignments/' + encodeURIComponent(personId), body, { retryUnauthorized: false });
  }
}

type Approvable = Partial<Pick<RView, 'declaration' | 'applicability' | 'in_force'>> | null | undefined;
/**
 * 28 Dec 2026: whether this server keeps the last approval in force until the next one is given. With an older one, saving or
 * sending a new version ends the approval at once and the desk refuses the next family, so the portal warns before it.
 */
export function keepsApproval(v: Approvable): boolean {
  return v?.in_force !== undefined;
}
/**
 * Whether a center goes by an approval, also while a newer version waits. `applicability.available` says if check-in is open. A
 * newer server gives the approval reason of an approved version too, once that approval has ended: it is all that someone who
 * isn't shown the private details learns about it.
 */
export function approvalCounts(v: Approvable): boolean {
  if (!v?.declaration || v.applicability?.reasons?.includes('EXPLICIT_MDRRMO_APPROVAL_REQUIRED')) return false;
  return v.declaration.state === 'approved' || keepsApproval(v);
}
/** The limits and rooms check-in goes by now; null when none are approved or this person isn't shown them. */
export function factsInForce(
  v: Approvable,
): (Pick<RInForce, 'centre_limit'> & { rooms: Omit<RInForce['rooms'][number], 'name'>[] }) | null {
  if (v?.in_force) return v.in_force;
  const m = v?.declaration?.state === 'approved' ? v.declaration.material : null;
  return m ? { centre_limit: m.centre_limit, rooms: (m.rooms ?? []).map((r) => ({ ...r, usable: r.ready === 'yes' })) } : null;
}
/**
 * Test matrix D2.11 and D4.2: the MDRRMO approves a center's profile and setup as they were (the server hashes both into
 * the approved source), so saving a change to either ends the approval and stops check-in, with every server. The line said
 * before such a save, with how many people are inside; empty when no approval is in force (none yet, or it already lapsed).
 */
export function approvalEndsNote(r: RView | null | undefined): string {
  const d = r?.declaration;
  if (!r || !approvalCounts(r) || (d?.state === 'approved' && d.decision?.kind === 'changes_requested')) return '';
  if (r.applicability.reasons.includes('APPROVED_MATERIAL_CHANGED')) return '';
  const inside = (r.basis?.counts ?? r.counter?.counts)?.present ?? 0;
  return (
    'Saving this change ends its readiness approval: check-in stops until it is approved again.' +
    (inside > 0 ? ' ' + inside + (inside === 1 ? ' person is' : ' people are') + ' inside now.' : '')
  );
}
/**
 * 28 Dec 2026: families keep arriving while a version is written, sent or approved, since the last approval stays in force, and
 * each of them made the press answer "changed, check again". The center is read once more right before it: with the same setup
 * and the same version only who is inside is newer, and the server checks them against the limits itself. With an older server
 * nobody comes in meanwhile, so what is on screen is used.
 */
export async function basisNow(api: Pick<CentreReadinessApi, 'get'>, centreId: string, r: RView, signal?: AbortSignal): Promise<string> {
  const old = r.basis!.basis_hash;
  if (!keepsApproval(r)) return old;
  const f = await api.get(centreId, signal);
  return f.basis?.source_hash === r.basis!.source_hash &&
    f.declaration?.version === r.declaration?.version &&
    f.declaration?.submission?.id === r.declaration?.submission?.id
    ? f.basis!.basis_hash
    : old;
}
