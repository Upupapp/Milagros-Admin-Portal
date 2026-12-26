import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import { fmtDate, manilaDay } from './dates';

/**
 * Residents, verification, households and duplicates from the backend (API mode, phase A2).
 * Every list is already limited to the person's barangays by the server; the portal never filters again.
 * Keys are the server's own (camelCase on resident DTOs, snake_case elsewhere).
 */

export interface Page<T> {
  items: T[];
  total?: number;
  next_cursor?: string | null;
}

export interface ResidentRow {
  id: string;
  residentNo: string;
  name: string;
  barangay: string;
  purok: string;
  address: string;
  birthdate: string | null;
  age: number | null;
  sex: string | null;
  civilStatus: string | null;
  mobile: string | null;
  /** FE-30 (BE-23): `verified` (the resident proved it with a code in the app), `staff` (entered by staff), or null. */
  mobileSource?: 'verified' | 'staff' | null;
  email: string | null;
  occupation: string | null;
  education: string | null;
  classes: string[];
  /** Sakuna step 5 (Kim, 19 Nov 2026): the Farmer's RSBSA number (DA) and the Fisherfolk's FishR number (BFAR); absent on older replies. */
  rsbsaNo?: string | null;
  fishrNo?: string | null;
  /** Sakuna step 7 (Kim, 20 Nov 2026): set by an approved barangay update (death, move out); absent on older replies. */
  deceasedOn?: string | null;
  movedOutOn?: string | null;
  movedTo?: string | null;
  /** When the account was closed because the resident asked for it (a completed deletion request); absent on older replies. */
  closed_at_request?: string | null;
  joined: string;
  completeness: number;
  /** Portal status: Verified, Unverified or Rejected. */
  status: string;
  /** Stored queue label, e.g. Pending Review. */
  queue: string;
  blocked: boolean;
  source: string;
  version: number;
  /** v1.1.2: the latest verification asked the resident for more information. */
  info_requested?: boolean;
  /** v1.1.2: the account is in an open pair in Duplicate accounts. */
  has_open_duplicate?: boolean;
  /** The latest verification's status (Revoked after Revoke verification, while the account reads Rejected). Absent on older replies. */
  latest_verification_status?: string | null;
}

export interface ResidentDetail extends ResidentRow {
  householdId: string | null;
  /** Own-profile household facts already returned by the Resident registry detail API. */
  household?: { housingOwnership?: string | null } | null;
  /** v1.1.1: the resident's latest verification submission (null if none). */
  latest_verification_id?: string | null;
  completenessSections?: { overall: number; sections: Record<string, string> };
  emergency?: { name: string; relationship: string; phone: string };
  history?: { what?: string; by?: string; at?: string; [k: string]: unknown }[];
  /** v1.1.2: what was asked (citizen shape), and the duplicate pair state. */
  info_request?: InfoRequest | null;
  duplicate_status?: 'open' | 'settled' | null;
  duplicate_id?: string | null;
}

/** Fields "Correct details" may change. The name is locked; moving barangay is a transfer. */
export interface ResidentPatch {
  birthdate?: string | null;
  sex?: 'Male' | 'Female' | null;
  civilStatus?: string | null;
  mobile?: string | null;
  email?: string | null;
  occupation?: string | null;
  education?: string | null;
  purok?: string | null;
  address?: string | null;
  classes?: string[];
  /** Sakuna step 5: optional registry numbers, up to 40 characters; null clears them. */
  rsbsa_no?: string | null;
  fishr_no?: string | null;
  expected_version: number;
}

export const SEX = ['Male', 'Female'];
export const CIVIL_STATUS = ['Single', 'Married', 'Widowed', 'Separated', 'Divorced'];
export const EDUCATION = [
  'No Formal Education',
  'Elementary',
  'High School',
  'Senior High School',
  'Vocational',
  'College',
  'Post Graduate',
];
/** The server's sector list (residents/options.ts CLASSES), in its order. Farmer and Fisherfolk: Sakuna step 5 (Kim, 19 Nov 2026). */
export const CLASSES = [
  'Senior Citizen',
  'Person with Disability (PWD)',
  'Solo Parent',
  'Registered Voter',
  '4Ps Beneficiary',
  'Farmer',
  'Fisherfolk',
];
export type MemberFlag =
  'is_senior_citizen' | 'is_pwd' | 'is_solo_parent' | 'is_voter' | 'is_four_ps_beneficiary' | 'is_farmer' | 'is_fisherfolk';
/** Each sector's flag on a household member write (the mobile Individual flags, snake_case). */
export const CLASS_FLAGS: Readonly<Record<string, MemberFlag>> = {
  'Senior Citizen': 'is_senior_citizen',
  'Person with Disability (PWD)': 'is_pwd',
  'Solo Parent': 'is_solo_parent',
  'Registered Voter': 'is_voter',
  '4Ps Beneficiary': 'is_four_ps_beneficiary',
  Farmer: 'is_farmer',
  Fisherfolk: 'is_fisherfolk',
};
/** The optional registry number each livelihood sector carries; its field shows only while that sector is ticked. */
export const REGISTRY_NUMBERS = [
  { sector: 'Farmer', key: 'rsbsa_no', label: 'RSBSA number' },
  { sector: 'Fisherfolk', key: 'fishr_no', label: 'FishR number' },
] as const;
/** A registry number as sent: trimmed, empty → null, and null while its sector is not ticked. */
export function registryNo(value: string | null | undefined, sectorTicked: boolean): string | null {
  const v = (value ?? '').trim();
  return sectorTicked && v ? v : null;
}

export interface Submission {
  id: string;
  attempt: number;
  status: string;
  id_type: string;
  id_scan_file_id: string | null;
  selfie_file_id: string | null;
  submitted_at: string;
  /** The review's decision. On a Revoked attempt with `revoked_at`, this is its approval; without it, the revocation. */
  decided_at: string | null;
  decided_by: string | null;
  /**
   * Round 9 (11 Dec 2026, a backend not deployed everywhere yet): when and by whom a Revoked attempt was revoked, kept apart
   * from its approval (`decided_*`). Absent from older servers, and null on attempts revoked before then.
   */
  revoked_at?: string | null;
  revoked_by?: string | null;
  checks: Record<string, boolean> | null;
  rejection: { reason: string; fixes: string; when?: string } | null;
  /** v1.1.1: staff asked for more information. The status stays Rejected; the portal says "Info requested". */
  info_request?: InfoRequest | null;
  /** v1.1.1: the resident's answer to an info request, on the Resubmitted attempt it opened. */
  response?: { message: string; at: string; to_submission_id: string } | null;
}

export interface InfoRequest {
  reason: string;
  message: string;
  requested_at: string;
  requested_by: string;
}

/** The label a verification shows: an info request reads "Info requested", not Rejected. */
export function verificationLabel(v: { status: string; info_request?: InfoRequest | null }): string {
  return v.status === 'Rejected' && v.info_request ? 'Info requested' : v.status;
}

/**
 * When an attempt was decided: a revocation's own date, not the day the attempt was sent (E2E 11 Dec 2026: an earlier
 * attempt showed "2 Nov 2026" beside a revoke reason added on 11 Dec). Null while the attempt waits.
 */
export function verificationDecidedOn(s: Submission): string | null {
  if (s.status === 'Pending Review' || s.status === 'Resubmitted') return null;
  if (s.status === 'Revoked' && s.revoked_at) return s.revoked_at;
  return s.rejection?.when ?? s.info_request?.requested_at ?? s.decided_at ?? null;
}

/**
 * Round 9 (11 Dec 2026): a Revoked attempt from a server that records the revocation apart: its approval (`decided_*`)
 * and its revocation (`revoked_*`), each with its own date and person. Null for any other attempt, and for one revoked
 * on a server without `revoked_at` (or before 11 Dec 2026), where `decided_*` is the revocation itself, as before.
 */
export function revokedApart(
  s: Submission,
): { approved: { at: string | null; by: string | null }; revoked: { at: string; by: string | null } } | null {
  if (s.status !== 'Revoked' || !s.revoked_at) return null;
  return { approved: { at: s.decided_at, by: s.decided_by }, revoked: { at: s.revoked_at, by: s.revoked_by ?? null } };
}

export interface QueueRow extends Submission {
  /** Backend (E2E 10 Dec 2026): true on the resident's latest attempt; older servers omit it. */
  latest_attempt?: boolean;
  resident_id: string;
  resident_no: string;
  name: string;
  barangay: string;
  account_status: string;
  blocked: boolean;
  waiting_days: number;
  can_review: boolean;
  /** Owner, 7 Dec 2026: the resident's sector keys (`core/sectors.ts`) by the registry's rule; [] when none. Absent on older replies. */
  sectors?: string[];
}

/** Revoke verification's reply: the revoked submission and the resident as saved (Rejected). Older servers may send less. */
export interface RevokeResult {
  submission?: Submission;
  resident?: Partial<ResidentRow>;
}

export interface VerificationDetail {
  submission: QueueRow;
  resident: ResidentRow;
  history: Submission[];
  checks: { key: string; step: string; label: string }[];
  rejections: { reason: string; fixes: string }[];
}

export type Decision =
  | { decision: 'approve'; checks: Record<string, boolean> }
  | { decision: 'reject'; reason: string; fixes: string; checks?: Record<string, boolean> }
  | { decision: 'request_info'; reason: string; message: string; checks?: Record<string, boolean> };

export interface HouseholdRow {
  id: string;
  barangay: string;
  family_name: string;
  head_name: string;
  resident_no: string;
  members: number;
  updated_at: string;
}

export interface HouseholdMember {
  id: string;
  full_name: string;
  relationship_to_head: string;
  sex: string | null;
  age: number | null;
  occupation: string | null;
  birthdate?: string | null;
  civil_status?: string | null;
  educational_attainment?: string | null;
  linked_account_id: string | null;
  /** The member's sectors, by the labels in {@link CLASSES}. */
  classes?: string[];
  /** Sakuna step 5: optional RSBSA (Farmer) and FishR (Fisherfolk) numbers. */
  rsbsa_no?: string | null;
  fishr_no?: string | null;
  /** v0.7: how a staff-entered person registered; null = not recorded (and for members with their own account). */
  registration_channel?: 'walk_in' | 'outreach' | null;
  /** v1.1.1: send it back as `expected_version` on a member write. */
  version?: number;
  /** Kim 20 Nov 2026: set by an approved barangay update (death, move out); absent on older replies. */
  deceased_on?: string | null;
  moved_out_on?: string | null;
  moved_to?: string | null;
}

export const RELATIONSHIPS = [
  'Spouse',
  'Son',
  'Daughter',
  'Father',
  'Mother',
  'Parent',
  'Sibling',
  'Grandchild',
  'Other Relative',
  'Non-Relative',
];
export const HOUSEHOLD_OPTIONS = {
  housing_ownership: ['Owned', 'Renting', 'Rent-Free with Consent', 'Informal Settler'],
  housing_type: ['Concrete', 'Semi-Concrete', 'Wood', 'Mixed / Light Materials'],
  water_source: ['Piped / Communal System', 'Deep Well', 'Shallow Well', 'Bottled / Refilled', 'Other'],
  toilet_facility: ['Water-Sealed (Own Use)', 'Water-Sealed (Shared)', 'Open Pit', 'None'],
  electricity_source: ['Grid-Connected (Meralco/Coop)', 'Solar', 'Shared / Informal Connection', 'None'],
} as const;

/** A member as sent to the server (only the fields that changed on an edit). */
export interface MemberWrite {
  full_name?: string;
  relationship_to_head?: string;
  sex?: string | null;
  birthdate?: string | null;
  civil_status?: string | null;
  occupation?: string | null;
  /** Sector flags (only the ones that changed on an edit). */
  is_senior_citizen?: boolean;
  is_pwd?: boolean;
  is_solo_parent?: boolean;
  is_voter?: boolean;
  is_four_ps_beneficiary?: boolean;
  is_farmer?: boolean;
  is_fisherfolk?: boolean;
  /** Sakuna step 5: optional registry numbers, up to 40 characters; null clears them. */
  rsbsa_no?: string | null;
  fishr_no?: string | null;
  /** Q-53 (a person without an account): how they registered with staff. Older records read "Not recorded"; staff may correct it. */
  registration_channel?: 'walk_in' | 'outreach';
  /** Account id or resident number; null unlinks (edit only). */
  linked_account_id?: string | null;
  expected_version?: number;
}

export interface HouseholdWrite {
  family_name?: string;
  household?: Record<string, string | number | boolean | null>;
  expected_version?: number;
}

export interface HouseholdDetail {
  id: string;
  barangay: string;
  address: string;
  purok: string;
  head: { account_id: string; resident_no: string; name: string } | null;
  info: Record<string, string | number | boolean | null>;
  families: { id: string; family_name: string; head_name: string; members: HouseholdMember[] }[];
  other_families: { id: string; family_name: string; head_name: string; members: HouseholdMember[] }[];
  counts: { families: number; residents: number };
  updated_at: string;
  /** v1.1.1: send it back as `expected_version` on a household write or a member add. */
  version?: number;
}

/** One of the household members' Dokyu requests or Tulong applications (GET /staff/households/{id}/applications). */
export interface HouseholdApplication {
  id: string;
  reference_no: string;
  kind: 'dokyu' | 'tulong';
  service: string;
  /** The stored request status (the app's labels). */
  status: string;
  submitted_at: string;
  closed_at: string | null;
  source: string;
  amount_centavos: number | null;
  /** Whose it is: `member_id` is null for the head of household. */
  member: { member_id: string | null; account_id: string; name: string; relationship: string };
}
/**
 * The household page's Applications charts: the applications of the household's people with an account over the last
 * `months` calendar months. A kind the person cannot open is left out, its count is null and it is named in `withheld`.
 */
export interface HouseholdApplications {
  household_id: string;
  months: number;
  /** First Manila date counted (YYYY-MM-DD). */
  from: string;
  as_of: string;
  accounts: number;
  items: HouseholdApplication[];
  counts: { dokyu: Record<string, number> | null; tulong: Record<string, number> | null };
  /** Cash released on the Tulong items counted; null when Tulong is withheld. */
  released_centavos: number | null;
  withheld: Array<'dokyu' | 'tulong'>;
}

export interface DuplicateSide {
  account_id: string;
  resident_no: string;
  name: string;
  kind: string;
  verified: boolean;
  status: string;
  blocked: boolean;
  fields: [string, string][];
}

export interface DuplicateMatch {
  rule: string;
  fields: string[];
  score: number;
}

export interface DuplicatePair {
  id: string;
  ref: string;
  barangay: string;
  status: 'open' | 'settled' | string;
  resolution: string | null;
  outcome: string;
  /** What matched when the pair was flagged; never re-scored. */
  match: DuplicateMatch;
  /**
   * E2E 11 Dec 2026 (backend): the same comparison on the two accounts as they are now; null when they no longer match by
   * any rule. Absent on older servers.
   */
  match_now?: DuplicateMatch | null;
  /** True when the accounts no longer match as they did when flagged. Absent on older servers (read as false). */
  details_changed?: boolean;
  detected_by: string;
  detected_at: string;
  citizen_response: string | null;
  sides: DuplicateSide[];
  same: boolean[];
  can_reopen: boolean;
  merged_request_ids: string[];
  history: { what: string; by: string; at: string }[];
  version: number;
}

type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class ResidentsApi {
  private readonly api = inject(ApiClient);
  private readonly id = (x: string) => encodeURIComponent(x);

  residents(q: Query) {
    return this.api.get<Page<ResidentRow>>('/staff/residents', { query: q });
  }
  resident(id: string) {
    return this.api.get<ResidentDetail>('/staff/residents/' + this.id(id));
  }
  /** v1.1.1: the reply is the record plus its history (ResidentSaveResult). */
  correct(id: string, patch: ResidentPatch) {
    return this.api.patch<ResidentDetail>('/staff/residents/' + this.id(id), patch);
  }
  /** FE-31 (BE-24): remove the resident's mobile number with a reason; the only way to take away one they verified. */
  removeMobile(id: string, reason: string, expected_version: number) {
    return this.api.post<ResidentDetail>('/staff/residents/' + this.id(id) + '/mobile/remove', { reason, expected_version });
  }
  transfer(id: string, barangay: string, reason: string) {
    return this.api.post<ResidentDetail>('/staff/residents/' + this.id(id) + '/transfer', { barangay, reason });
  }
  revoke(residentId: string, reason: string) {
    return this.api.post<RevokeResult | undefined>('/staff/residents/' + this.id(residentId) + '/verification/revoke', { reason });
  }

  queue(q: Query, signal?: AbortSignal) {
    return this.api.get<Page<QueueRow>>('/staff/verification-queue', { query: q, signal });
  }
  verification(id: string) {
    return this.api.get<VerificationDetail>('/staff/verification/' + this.id(id));
  }
  decide(id: string, d: Decision) {
    return this.api.post<unknown>('/staff/verification/' + this.id(id) + '/decision', d);
  }

  households(q: Query) {
    return this.api.get<Page<HouseholdRow>>('/staff/households', { query: q });
  }
  household(id: string) {
    return this.api.get<HouseholdDetail>('/staff/households/' + this.id(id));
  }
  /** The household members' Dokyu requests and Tulong applications of the last 12 months (household page charts). */
  householdApplications(id: string) {
    return this.api.get<HouseholdApplications>('/staff/households/' + this.id(id) + '/applications');
  }
  /** v1.1.1 staff household writes; each answers with the whole household page. */
  editHousehold(id: string, body: HouseholdWrite) {
    return this.api.patch<HouseholdDetail>('/staff/households/' + this.id(id), body);
  }
  addMember(id: string, body: MemberWrite) {
    return this.api.post<HouseholdDetail>('/staff/households/' + this.id(id) + '/members', body);
  }
  editMember(id: string, memberId: string, body: MemberWrite) {
    return this.api.patch<HouseholdDetail>('/staff/households/' + this.id(id) + '/members/' + this.id(memberId), body);
  }
  removeMember(id: string, memberId: string, version?: number) {
    return this.api.delete<HouseholdDetail>('/staff/households/' + this.id(id) + '/members/' + this.id(memberId), {
      query: { expected_version: version },
    });
  }

  duplicates(q: Query, signal?: AbortSignal) {
    return this.api.get<Page<DuplicatePair>>('/staff/duplicates', { query: q, signal });
  }
  duplicate(id: string, signal?: AbortSignal) {
    return this.api.get<DuplicatePair>('/staff/duplicates/' + this.id(id), { signal });
  }
  resolve(id: string, decision: 'same' | 'different', version: number, mergeRequests = false, dispatchGuard?: () => boolean) {
    return this.api.post<DuplicatePair>(
      '/staff/duplicates/' + this.id(id) + '/resolve',
      { decision, merge_requests: mergeRequests, expected_version: version },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
  reopen(id: string, reason: string, dispatchGuard?: () => boolean) {
    return this.api.post<DuplicatePair>(
      '/staff/duplicates/' + this.id(id) + '/reopen',
      { reason },
      { retryUnauthorized: false, dispatchGuard },
    );
  }
}

/** Server text with dates inside ("Verified since 2026-10-04") in the portal's format. */
export function humanDates(text: string | null | undefined): string {
  return (text ?? '').replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?/g, (m) => fmtDate(m));
}

/** Server field labels the portal words differently. */
export function fieldLabel(label: string): string {
  return label === 'Birthday' ? 'Date of birth' : label;
}

/** Whole years from a date of birth to today (Manila), or null. */
export function ageFrom(birthdate: string | null | undefined, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdate ?? '');
  if (!m) return null;
  const [y, mo, d] = manilaDay(now).split('-').map(Number);
  return y - Number(m[1]) - (mo < Number(m[2]) || (mo === Number(m[2]) && d < Number(m[3])) ? 1 : 0);
}

/** Pill tone for a resident or verification status. */
/** FE-30: how a resident's mobile number reached the LGU, as the record shows it ('' when there is no number). */
export function mobileSourceLabel(r: Pick<ResidentRow, 'mobile' | 'mobileSource'>): string {
  if (!r.mobile) return '';
  return r.mobileSource === 'verified' ? 'Verified by the resident' : r.mobileSource === 'staff' ? 'Entered by staff' : 'Unverified';
}

/** FE-30: `0919 000 9077`, `+63 919 000 9077` → `09190009077`, as the server stores it; null if not a PH mobile. */
export function phMobile(input: string): string | null {
  const m = /^(?:\+?63|0)?(9\d{9})$/.exec(input.replace(/[\s\-().]/g, ''));
  return m ? '0' + m[1] : null;
}

/** Raw keys whose plain words would read wrong ("rsbsa no", "is farmer"). */
const KEY_WORDS: Readonly<Record<string, string>> = {
  rsbsa_no: 'RSBSA number',
  fishr_no: 'FishR number',
  is_farmer: 'Farmer',
  is_fisherfolk: 'Fisherfolk',
};
/**
 * Readable history line. v1.1.1 writes household changes with raw keys in `what`
 * ("family_member.added changed", "household.monthly_income changed"); those are turned into words here.
 */
export function historyLabel(h: { what?: string; field?: unknown; old?: unknown; new?: unknown; [k: string]: unknown }): string {
  const field = typeof h.field === 'string' ? h.field : '';
  const name = (v: unknown) =>
    v && typeof v === 'object' && typeof (v as { full_name?: unknown }).full_name === 'string'
      ? (v as { full_name: string }).full_name
      : '';
  const words = (k: string) => KEY_WORDS[k] ?? k.replace(/_/g, ' ');
  if (field === 'family_member.added') return name(h.new) ? `${name(h.new)} added to the household` : 'Household member added';
  if (field === 'family_member.removed') return name(h.old) ? `${name(h.old)} removed from the household` : 'Household member removed';
  if (field === 'family_member.updated') {
    const keys = h.new && typeof h.new === 'object' ? Object.keys(h.new).filter((k) => k !== 'id') : [];
    return keys.length ? `Household member changed: ${keys.map(words).join(', ')}` : 'Household member changed';
  }
  if (field.startsWith('household.')) return `Household ${words(field.slice(10))} changed`;
  return h.what ?? (typeof h['action'] === 'string' ? (h['action'] as string) : 'Change');
}
