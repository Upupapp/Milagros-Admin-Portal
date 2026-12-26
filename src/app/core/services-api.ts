import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import type { Page } from './residents-api';
import { peso } from './money';
import type { ServiceDefinition } from './service-def';
import type { ImportedInfo } from './imports-api';

export type { ServiceDefinition };

/**
 * Dokyu and Tulong requests, the services catalogue, payments and Tulong windows from the backend (API mode, A3).
 * Lists are already limited to the person's barangays by the server. Every request write sends the `version` the
 * person saw; a 409 STALE or VERSION_CONFLICT means someone else got there first (see {@link isConflict}).
 */

export interface RequestRow {
  id: string;
  reference_no: string;
  kind: 'dokyu' | 'tulong';
  service_key: string;
  item: string;
  type_name: string;
  applicant_name: string;
  barangay: string;
  status: string;
  stage: number;
  submitted_at: string;
  source: string;
  handled_by: string;
  claimed_by_user_id: string | null;
  claimed_by_name: string | null;
  open_flags: number;
  requires_payment: boolean;
  paid: boolean;
  appeal_state: string | null;
  can_work: boolean;
  version: number;
  /** Historical imports: what the file said, for a past record imported from a file (source Imported); null or absent otherwise. */
  imported?: ImportedInfo | null;
}

/** A next step the server says this request can take, with whether this person may take it now. */
export interface Step {
  label: string;
  action: string;
  to: string;
  danger: boolean;
  allowed: boolean;
  /** Why it cannot be taken yet ('' when it can). */
  blocked: string;
}

export interface Requirement {
  label: string;
  mandatory: boolean;
  received: boolean;
  flag: { id: string; reason: string; flagged_at: string } | null;
  file_ids: string[];
  /** `text`: met by what the resident typed in Purpose, so they correct the words, not a file. `office`: a step the office does itself. Missing on older servers. */
  answer?: 'file' | 'text' | 'office';
}

/** Where a request came from, in words: the server stores every walk-in as "Barangay Encoder", whoever filed it. */
export const sourceText = (source: string) => (source === 'Barangay Encoder' ? 'Walk-in' : source);

export interface HistoryEntry {
  status: string;
  at: string;
  remarks: string | null;
  actor: string;
  by_user_id?: string | null;
  /** BE-11: `step` for a status change, `note` for a remark that leaves the status as it was. Missing on older servers. */
  kind?: 'step' | 'note';
}

export interface RequestDetail extends RequestRow, Released {
  /** Missing on older servers. */
  contact?: RequestContact | null;
  answers: { step: string; key: string; label: string; value: unknown }[];
  requirements: Requirement[];
  /** BE-11 adds `refund_due`: the request closed undelivered after it was paid, and the money is owed back. */
  payment: {
    required: boolean;
    fee: string;
    needs_fee: boolean;
    paid: boolean;
    method: string | null;
    reference: string | null;
    /** The Official Receipt no. of a counter payment (null when none was recorded). Missing on older servers. */
    or_number?: string | null;
    refund_due?: boolean;
    refund_payment_ids?: string[];
  };
  history: HistoryEntry[];
  steps: Step[];
  missing_actions: string[];
  wrong_level: boolean;
  appeal: {
    grounds: string;
    filed_at: string;
    state: 'open' | 'granted' | 'denied';
    decision: string | null;
    decided_at: string | null;
    decided_by: string | null;
    filed_by: string;
    rejected_by: string;
    rejected_by_user_id: string | null;
  } | null;
  /** The claim code is never shown to staff: the resident presents it at pickup. */
  release: {
    expires_at: string | null;
    marked_at: string;
    released_at: string | null;
    released_by: string | null;
    released_to: string | null;
    pickup: string;
    method: 'claim_code' | 'id_checked' | null;
    id_check?: { id_type: string; last4: string; label: string } | null;
  } | null;
  rejection: { reason: string | null; guidance: string | null; rejected_at: string | null } | null;
  request?: {
    purpose?: string;
    /** An application the clean-up went over (27 Dec 2026): what was written and uploaded is gone, who got the help stays. */
    cleared_at?: string;
    office?: string;
    expectedDays?: string;
    fee?: string;
    appeal_until?: string | null;
    claim_code_expires_at?: string | null;
    /** Tulong: the amount approved, when the approver entered one. Missing on older servers. */
    amount_approved_centavos?: number | null;
    amount_approved?: string | null;
    /** The fee was set by the office for this request, so it can be corrected until it is paid. */
    fee_assessed?: boolean;
    /** The fee as it stands now; null while it is not set. Missing on older servers. */
    fee_centavos?: number | null;
    /** Money due back or given back (null when none). Missing on older servers. */
    refund?: RefundView | null;
    /** The fee is paid, and another payment of the request is owed back or was refunded. Null when none; missing on older servers. */
    other_refund?: RefundView | null;
    [k: string]: unknown;
  };
}

/** Money of a request that is due back or was given back: how much, and who gives it. */
export interface RefundView {
  state: 'due' | 'partial' | 'refunded';
  amount_centavos: number;
  amount: string;
  office?: string | null;
}

/** What a Tulong release really gave: the amount and how it was given. Null until released; missing on older servers. */
export interface Released {
  amount_released_centavos?: number | null;
  amount_released?: string | null;
  released_as?: string | null;
}

/** The contact details the resident typed for one application (they can differ from their profile). */
export interface RequestContact {
  name?: string | null;
  barangay?: string | null;
  purok?: string | null;
  mobile?: string | null;
  email?: string | null;
}

/** An open request found by a search whose fee is unpaid, with no payment waiting (GET /staff/payments, for a cashier). */
export interface UnpaidRequest {
  request_id: string;
  request_reference: string;
  applicant_name: string;
  type_name: string;
  item: string;
  barangay: string;
  handled_by: 'barangay' | 'lgu';
  /** How the resident chose to pay. */
  method: string | null;
  amount_centavos: number;
  amount: string;
}

/** The transition body. Only the fields the chosen step needs are sent. */
export interface Transition {
  to: string;
  version: number;
  remarks?: string;
  reason?: string;
  guidance?: string;
  requirement?: string;
  released_to?: string;
  claim_code?: string;
  /** v1.1.3: the ID shown when there is no claim code (replaces the deprecated `id_checked` + remarks). */
  id_type?: string;
  last4?: string;
  grounds?: string;
  /** A Tulong approval only: the amount approved, in centavos; left out when the approver entered none. */
  amount_approved_centavos?: number;
  /** QA (1 Dec 2026): a Tulong release's payout (form and the amount released); the server's form when left out. */
  payout?: { form?: 'Cash' | 'Goods' | 'Service'; amount_centavos?: number | null; description?: string };
}

export interface ServiceRow {
  key: string;
  kind: 'dokyu' | 'tulong';
  item: string;
  name: string;
  group: string;
  office: string;
  fee: string;
  days: string;
  status: string;
  published_version: number | null;
  has_draft: boolean;
  can_manage: boolean;
}

/** One service in the public catalogue (`GET /catalog/:key`): the published definition plus its state. */
export interface CatalogItem {
  key: string;
  kind: 'dokyu' | 'tulong';
  item: string;
  name: string;
  status: string;
  version?: number;
  accepting_requests?: boolean;
  closed_reason?: string | null;
  requirements: string[];
  requirements_detail?: { label: string; mandatory: boolean }[];
  [k: string]: unknown;
}

export interface ServiceDetail {
  key: string;
  kind: 'dokyu' | 'tulong';
  item: string;
  status: string;
  published_version: number | null;
  draft_version: number | null;
  live: ServiceDefinition | null;
  draft: ServiceDefinition | null;
  versions: { version: number; published_at: string | null; published_by: string | null }[];
  optional_requirements: string[];
  can_manage: boolean;
  /** v1.1.2: sent back as `expected_version` on catalogue writes. */
  version?: number;
  /** v1.1.2: `walk_in` for counter staff without the catalogue page (live form only, no draft). */
  access?: 'manage' | 'view' | 'walk_in' | string;
  /** DOKYU-TWO (BE 741d71e): what this person may do; for Dokyu, publish, restore and copy are the Super Admin's only. */
  can_publish?: boolean;
  can_restore?: boolean;
  can_copy?: boolean;
  /** A published Dokyu service taken out of the app (stored as Archived). */
  switched_off?: boolean;
  /** QA6-03: switched back on; the app shows its fee and processing time as samples until the next publish. */
  sample_values?: boolean;
}

/** The catalogue's mark on a fee or time the office has not confirmed (backend `SAMPLE_SUFFIX`, the app's `kSampleConfirmLine`). */
export const SAMPLE_SUFFIX = ' · Sample: confirm with the office';

/** A fee or time without the catalogue's sample mark, for a button label ("Record ₱155.00"). */
export function withoutSampleNote(text: string | null | undefined): string {
  return (text ?? '').split(SAMPLE_SUFFIX).join('').trim();
}

/** True when a fee or time carries the catalogue's sample mark. */
export function hasSampleNote(text: string | null | undefined): boolean {
  return !!text && text.includes(SAMPLE_SUFFIX);
}

/** A fee or time with the sample mark at most once, at the end (QA: it showed twice in one line). */
export function sampleOnce(text: string | null | undefined): string {
  const t = text ?? '';
  return t.split(SAMPLE_SUFFIX).length > 2 ? withoutSampleNote(t) + SAMPLE_SUFFIX : t;
}

/** The Official Receipt no. a counter payment needs (3 to 40 characters, the server's rule). */
export const OR_NUMBER = { label: 'Official Receipt no.', min: 3, max: 40 } as const;
export const OR_HINT = 'The number on the paper receipt you hand the resident. It shows on their receipt in the app.';
export const orNumberOk = (v: string) => v.trim().length >= OR_NUMBER.min && v.trim().length <= OR_NUMBER.max;

/** The Official Receipt no. is already on another payment (409 OR_NUMBER_USED), in words for its field; '' for any other error. */
export function orUsedText(e: unknown): string {
  if (!(e instanceof ApiError) || e.code !== 'OR_NUMBER_USED') return '';
  const ref = (e.details as { payment_ref?: unknown } | undefined)?.payment_ref;
  return (
    'This Official Receipt no. is already on ' +
    (typeof ref === 'string' && ref ? 'payment ' + ref : 'another payment') +
    '. Check the number on the paper receipt.'
  );
}

/**
 * A document's fee as staff type it, as residents read it: "155" is "₱155.00"; 0 or "free" is "Free"; "Assessed by the
 * office" stays. The catalogue's sample mark is kept. Null when it cannot be read as a fee.
 */
export function readFee(typed: string): string | null {
  const t = typed.trim();
  const sample = t.endsWith(SAMPLE_SUFFIX);
  const core = sample ? t.slice(0, -SAMPLE_SUFFIX.length).trim() : t;
  if (/^free$/i.test(core)) return 'Free';
  if (/assessed by the office/i.test(core)) return t;
  const m = /^₱?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/.exec(core);
  if (!m) return null;
  const c = Math.round(Number(m[1].replace(/,/g, '') + (m[2] ?? '')) * 100);
  // Below one peso or above a million the server refuses it.
  if (c > 100_000_000 || (c && c < 100)) return null;
  return c ? peso(c) + (sample ? SAMPLE_SUFFIX : '') : 'Free';
}

/** True when a service's fee is a set amount, so it can be taken at the counter while filing. */
export const feeIsSet = (fee: string | null | undefined) => /^₱\s?[0-9,]+(?:\.[0-9]+)?$/.test(withoutSampleNote(fee));

/** Pesos as typed, in centavos: null when blank, NaN when not a peso amount from 0.01 to 1,000,000 with up to two decimals. */
export function typedCentavos(v: string | number | null | undefined): number | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  const c = Math.round(Number(t) * 100);
  return c > 0 && c <= 100_000_000 ? c : NaN;
}

export interface Payment {
  id: string;
  ref: string;
  request_id: string;
  request_reference: string;
  method: 'GCash' | 'Maya' | 'Onsite';
  provider: string;
  amount_centavos: number;
  amount: string;
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'refunded';
  paid_at: string | null;
  refunded_centavos: number;
  created_at: string;
  barangay: string;
  item: string;
  /** Which level takes the fee (BE, after QA of E2E2-02): a Barangay Treasurer may record only barangay fees. Missing on older servers. */
  handled_by?: 'barangay' | 'lgu' | 'municipal' | null;
  refunds: { refund_ref: string; amount_centavos: number; reason: string; by: string; at: string }[];
  version: number;
  /** BE-11: the paid request's status (null when it is gone). Missing on older servers. */
  request_status?: string | null;
  /** Paid and owed back, not fully refunded yet: the request closed undelivered (Cancelled or Rejected), or was paid twice. */
  refund_due?: boolean;
  /** What happened to the payment; BE-11 voids a closed request's pending payment (`expired` with a `voided` event). */
  events?: { type: string; at: string }[];
  /** The service's name, when the server sends it (otherwise the page looks it up in the catalogue by item). */
  service_name?: string;
  /** The Official Receipt no. the cashier entered (null when none). Missing on older servers. */
  or_number?: string | null;
}

/** Request statuses that end a request (the backend's DONE_STATUSES): it takes no more payments. */
export const CLOSED_REQUEST = new Set(['Released', 'Rejected', 'Cancelled', 'Completed', 'Archived']);

/** A pending payment voided because its request closed (BE-11: status `expired`, with a last event `voided`). */
export function isVoided(p: Pick<Payment, 'status' | 'events'>): boolean {
  return p.status === 'expired' && p.events?.at(-1)?.type === 'voided';
}

export interface WindowSpec {
  mode: 'always' | 'dates';
  from: string;
  to: string;
  slots: number | null;
}

export interface Program {
  key: string;
  name: string;
  item: string;
  service_status: string;
  window: WindowSpec;
  eligibility: { minAge: number | null; maxAge: number | null; barangays: string[]; oncePer: 'none' | 'year' | 'ever' };
  slots_taken: number;
  slots_remaining: number | null;
  window_status: 'Open' | 'Closed' | 'Opening soon' | 'Full';
  closed_reason: string | null;
  overridden: boolean;
  closed_by_staff: boolean;
  auto_closed_at: string | null;
  assistance: { form: string; amount: string };
  version: number;
}

export interface WindowChange {
  window?: WindowSpec;
  open?: boolean;
  reason?: string;
  reset?: boolean;
  version: number;
}

export interface WalkIn {
  resident_id: string;
  service_key: string;
  purpose: string;
  form_fields: Record<string, unknown>;
  received: string[];
  /** Scans or photos of the papers, uploaded before. */
  attachments?: { requirement: string; file_id: string }[];
  pay_now?: 'Onsite' | 'GCash' | 'Maya';
  /** With `pay_now`: the paper Official Receipt no. */
  or_number?: string;
  remarks?: string;
}

/** The IDs an officer may record at release or payout when there is no claim code (backend 1.1.3 `id_type`). */
export const RELEASE_ID_TYPES: { key: string; label: string }[] = [
  ['philsys', 'PhilSys National ID'],
  ['drivers_license', "Driver's License"],
  ['passport', 'Passport'],
  ['umid', 'UMID'],
  ['sss', 'SSS ID'],
  ['gsis', 'GSIS ID'],
  ['prc', 'PRC ID'],
  ['postal', 'Postal ID'],
  ['voters', "Voter's ID"],
  ['philhealth', 'PhilHealth ID'],
  ['tin', 'TIN ID'],
  ['pagibig', 'Pag-IBIG ID'],
  ['senior', 'Senior Citizen ID'],
  ['pwd', 'PWD ID'],
  ['nbi', 'NBI Clearance'],
  ['resident_id', 'Resident ID'],
].map(([key, label]) => ({ key, label }));

/** Someone else changed the record since it was read (the request endpoints say STALE, the store VERSION_CONFLICT). */
export function isConflict(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'STALE' || e.code === 'VERSION_CONFLICT' || e.code === 'SLOT_TAKEN');
}

/** The portal's words for the request-workflow error codes; anything else falls back to the shared copy. */
export const REQUEST_COPY: Record<string, string> = {
  STALE: 'Someone else changed this request while you had it open. It has been reloaded; check it and try again.',
  VERSION_CONFLICT:
    'Someone else changed this request while you had it open. It has been reloaded with their changes; check it and try again.',
  ILLEGAL_TRANSITION: 'That step is no longer possible for this request. It has been reloaded.',
  STEP_BLOCKED: 'That step is blocked for now.',
  WRONG_LEVEL: 'This request is handled at another level (barangay or LGU office).',
  ALREADY_CLAIMED: 'Someone else is already working on this request.',
  CLAIM_CODE_MISMATCH: "That claim code doesn't match. Check the code in the resident's app, or check a valid ID instead.",
  FULL_ID_NOT_ALLOWED: 'Do not enter the full ID number. Choose the ID type and type only its last 4 digits.',
  CLAIM_CODE_REQUIRED: "Enter the claim code from the resident's app, or record the ID check.",
  CLAIM_CODE_EXPIRED: 'That claim code has expired. Issue a new one; it goes to the resident.',
  RESIDENT_NOT_VERIFIED: 'Only verified residents can have walk-in requests.',
  DOKYU_SERVICE_NOT_OFFERED: 'This service is switched off, so it cannot be requested. Requests already filed are still being handled.',
  SUPER_ADMIN_ONLY: 'Only the Super Admin can do this for a Dokyu service.',
  SERVICE_CLOSED: 'This service is not taking requests right now.',
  SLOT_TAKEN: 'Someone else just took the last slot. Reload and try again.',
};

type Query = Record<string, string | number | boolean | null | undefined>;

@Injectable({ providedIn: 'root' })
export class ServicesApi {
  private readonly api = inject(ApiClient);
  private readonly id = (x: string) => encodeURIComponent(x);

  requests(q: Query) {
    return this.api.get<Page<RequestRow>>('/staff/requests', { query: q });
  }
  request(id: string) {
    return this.api.get<RequestDetail>('/staff/requests/' + this.id(id));
  }
  transition(id: string, t: Transition, dispatchGuard?: () => boolean) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/transition', t, { retryUnauthorized: false, dispatchGuard });
  }
  claim(id: string, force = false) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/claim', force ? { force: true } : {});
  }
  unclaim(id: string) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/unclaim', {});
  }
  receive(id: string, requirement: string, received: boolean) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/requirements', { requirement, received });
  }
  /** `amount` in pesos, with centavos when needed. It can be corrected until the fee is paid. */
  assessFee(id: string, amount: number) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/fee', { amount });
  }
  /** A counter payment through the mock provider (Onsite cash, or GCash/Maya at the counter). */
  /** Records a payment on a request; a counter (Onsite) payment carries the Official Receipt no. */
  pay(id: string, method: 'Onsite' | 'GCash' | 'Maya', orNumber = '') {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/payment', {
      method,
      ...(method === 'Onsite' && orNumber ? { or_number: orNumber } : {}),
    });
  }
  reissueClaimCode(id: string) {
    return this.api.post<RequestDetail>('/staff/requests/' + this.id(id) + '/claim-code', {});
  }
  walkIn(body: WalkIn) {
    return this.api.post<RequestDetail>('/staff/requests/walk-in', body);
  }

  services(kind: 'dokyu' | 'tulong') {
    return this.api.get<{ items: ServiceRow[]; can_add: boolean }>('/staff/services', { query: { kind } });
  }
  service(key: string) {
    return this.api.get<ServiceDetail>('/staff/services/' + this.id(key));
  }
  /** The public catalogue (published and paused services, with the form). Needs no catalogue access. */
  catalogue() {
    return this.api.get<{ dokyu: CatalogItem[]; tulong: CatalogItem[] }>('/catalog');
  }
  catalogueItem(key: string) {
    return this.api.get<CatalogItem>('/catalog/' + this.id(key));
  }
  /**
   * The service for a walk-in. Since v1.1.2 the staff endpoint also answers counter staff who have the queue and
   * Process on the item but not the catalogue page (`access: 'walk_in'`, live form only), so no public-catalogue
   * fallback is needed.
   */
  walkInService(key: string): Promise<ServiceDetail> {
    return this.service(key);
  }
  /** `expectedVersion` is the service `version` read (409 VERSION_CONFLICT when someone else saved first). */
  saveDraft(key: string, definition: ServiceDefinition, optional: string[], expectedVersion?: number) {
    return this.api.put<ServiceDetail>('/staff/services/' + this.id(key) + '/draft', {
      definition,
      optional_requirements: optional,
      ...(expectedVersion !== undefined ? { expected_version: expectedVersion } : {}),
    });
  }
  /**
   * A new service as a draft (POST /staff/services): the server fills the rest from its blank service. Needs the Approve
   * action on something in the tab (Ella's relief redesign, 21 Dec 2026: staff can add relief programs).
   */
  create(kind: 'tulong', definition: Pick<ServiceDefinition, 'name' | 'group' | 'office' | 'description'>) {
    return this.api.post<ServiceDetail>('/staff/services', { kind, definition });
  }
  /** A draft copy of a service (POST /staff/services/:key/copy); Dokyu: Super Admin only (DOKYU-TWO-SERVICES). */
  copy(key: string) {
    return this.api.post<ServiceDetail>('/staff/services/' + this.id(key) + '/copy', {});
  }
  /** publish, pause, resume, archive, restore (the version goes in the query). */
  move(key: string, move: 'publish' | 'pause' | 'resume' | 'archive' | 'restore', expectedVersion?: number) {
    return this.api.post<ServiceDetail>(
      '/staff/services/' + this.id(key) + '/' + move,
      {},
      expectedVersion !== undefined ? { query: { expected_version: expectedVersion } } : undefined,
    );
  }

  /**
   * Payments; v1.1.2 adds `barangay`, `limit`/`cursor` with `total` and `next_cursor`. Newer servers also take `q` and
   * `refund_due`, and answer `paid_centavos`: paid less refunds over the whole filtered list. With `q`, a cashier also gets
   * `unpaid_requests`: requests to collect that have no payment row yet.
   */
  payments(q: Query) {
    return this.api.get<{
      items: Payment[];
      total?: number;
      paid_centavos?: number;
      unpaid_requests?: UnpaidRequest[];
      next_cursor?: string | null;
    }>('/staff/payments', { query: q });
  }
  markPaid(id: string, orNumber: string) {
    return this.api.post<Payment>('/staff/payments/' + this.id(id) + '/mark-paid', orNumber ? { or_number: orNumber } : {});
  }
  refund(id: string, reason: string, amountCentavos?: number) {
    return this.api.post<Payment>(
      '/staff/payments/' + this.id(id) + '/refund',
      amountCentavos ? { reason, amount_centavos: amountCentavos } : { reason },
    );
  }

  programs() {
    return this.api.get<{ items: Program[] }>('/staff/programs');
  }
  program(key: string) {
    return this.api.get<Program>('/staff/programs/' + this.id(key) + '/window');
  }
  setWindow(key: string, change: WindowChange) {
    return this.api.put<Program>('/staff/programs/' + this.id(key) + '/window', change);
  }
}
