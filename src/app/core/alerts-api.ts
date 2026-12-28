import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { TownAdvisory } from './town-advisories';
export interface AlertRow {
  id: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface AlertPage<T> {
  items: T[];
  next_cursor: string | null;
}
export interface AlertProvenance {
  source: string;
  checked_at: string;
  expires_at: string;
}
export interface AlertCommunityData {
  office_id: string;
  barangay_id: string;
  name: string;
  provenance: AlertProvenance;
  active: boolean;
}
export interface AlertCommunity extends AlertRow, AlertCommunityData {
  /** BE-16: active memberships (on the list only). */ member_count?: number;
}
/** BE-16 `GET /staff/alert-communities/:id/members`: one resident in an audience, without contacts. */
export interface AlertMember {
  user_id: string;
  membership_id: string;
  version: number;
  display_name: string;
  purok: string | null;
  resident_no: string;
  current: boolean;
  checked_at: string;
  expires_at: string;
}
/** One of a resident's audience memberships as the candidate search gives it; `community_name` is null outside your scope. */
export interface AlertCandidateMembership {
  community_id: string;
  community_name: string | null;
  version: number;
  active: boolean;
}
/**
 * BE-16/BE-21 `GET /staff/alert-communities/:id/candidates`: a resident of the audience's barangay. A resident can be in
 * several audiences (owner, 18 Nov 2026): `membership` is the one of THIS audience (null when never in it, so version 0)
 * and `memberships` every one they hold, this one included.
 */
export interface AlertCandidate {
  user_id: string;
  display_name: string;
  purok: string | null;
  resident_no: string;
  account_status: string;
  membership: AlertCandidateMembership | null;
  memberships: AlertCandidateMembership[];
}
export interface AlertMembership extends AlertRow {
  user_id: string;
  community_id: string;
  provenance: AlertProvenance;
  active: boolean;
  account_fingerprint: string;
}
export interface AlertContent {
  office_id: string;
  title: string;
  authority: string;
  /** Owner (13 Dec 2026): staff-only and never shown in the app, so no longer asked; older drafts may still carry it. */
  authority_source?: string | null;
  level: 'info' | 'warning' | 'danger';
  audience: 'communities' | 'municipality_public';
  community_ids: string[];
  body: string;
  /** The app's "What to do" panel. */
  /** Owner (14 Dec 2026): optional, like `assistance`; the server stores a blank one as null. */
  protective_action: string | null;
  /** The app's "Available assistance" panel; optional (owner, 13 Dec 2026), null when an advisory offers none. */
  assistance: string | null;
  /** Owner (13 Dec 2026): staff-only and never shown in the app, so no longer asked; older drafts may still carry them. */
  assistance_source?: string | null;
  source_url?: string | null;
  issued_at: string;
  expires_at: string;
  push_text: string;
  sms_text: string;
}
export interface AlertChecks {
  audience: true;
  action: true;
  equivalence: true;
}
export interface AlertApproval {
  content_revision: number;
  audience_fingerprint: string;
  checks: AlertChecks;
  /** Owner (14 Dec 2026): null when the reviewer gave no evidence source. */
  source: string | null;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
}
export type AlertStage = 'Draft' | 'In_review' | 'Approved' | 'Published' | 'Withdrawn' | 'Superseded';
export interface CanonicalAlert extends AlertRow {
  advisory_id: string;
  office_id: string;
  content: AlertContent;
  content_revision: number;
  state: AlertStage;
  review: AlertApproval | null;
  approval: AlertApproval | null;
  published_at: string | null;
  published_by_user_id: string | null;
  withdrawal_reason: string | null;
  superseded_by: string | null;
  legacy_origin: 'Draft' | 'Published' | 'Archived' | null;
  /** FE-31 (BE-24): who the advisory reached when it was published; later audience changes do not change it. */
  publication?: {
    audience_fingerprint: string;
    recipient_count: number;
    captured_at: string;
    source: 'publish' | 'migrated';
    /** Owner (28 Dec 2026): the communities still waiting for a follow-up since it was published. Absent from an older server. */
    followup_needed?: AlertFollowupNeeded[];
  } | null;
}
/** A community that needs a follow-up, and how many of its residents the advisory can't reach, each once. */
export interface AlertFollowupNeeded {
  community_id: string;
  residents: number;
}
export interface AlertCoverage {
  community_id: string;
  current: boolean;
  reason: string | null;
  known_registered_eligible: number;
  /**
   * E2E (10 Dec 2026): the residents with the app in this community's barangay whom none of the advisory's communities
   * reaches (communities in one barangay share it). Publishing needs a follow-up for a community when it, or a missing
   * phone or device, is above 0. Null only from a server older than 10 Dec 2026.
   */
  unresolved_registered: number | null;
  missing_phone: number;
  missing_device: number;
  /** Who a follow-up here is for, each resident once; an older server leaves it out. */
  not_reached?: number;
  muted_push: number;
  paused_push: number;
  provider_delivered: number | null;
  outreach_confirmed: boolean;
}
export interface AlertAudience {
  captured_at: string;
  fingerprint: string;
  current: boolean;
  complete_population: 'unknown';
  known_registered_eligible: number;
  unresolved_registered: number;
  communities: AlertCoverage[];
  template_paused: boolean;
  source: string;
  provider: 'unavailable';
  /** What a send by text needs now; only from `GET …/audience`, and not from an older server. */
  sms?: AlertSmsNeeds;
}
/** The texts a send needs against the day's limit (25 Dec 2026). Both limits count texts as long as this advisory's. */
export interface AlertSmsNeeds {
  /** One a phone number, and only those not sent yet. */
  texts_needed: number;
  /** Null: there is no daily limit. */
  texts_left_today: number | null;
  daily_limit: number | null;
  parts_per_text: number;
}
/** The answer to a send or a retry. */
export interface AlertSendResult {
  advisory_version: number;
  /** Every message queued. An older server leaves it out and lists them all in `deliveries`: read it with {@link sentCount}. */
  queued_count?: number;
  /** About how many of those texts the daily limit stops today. */
  over_daily_limit_count?: number;
  /** The first 200 at most. */
  deliveries: AlertDelivery[];
  skipped: Record<string, number>;
}
export const sentCount = (r: Pick<AlertSendResult, 'queued_count' | 'deliveries'>) => r.queued_count ?? r.deliveries.length;
/** The most failed sends one Retry takes (the server's own limit). */
export const RETRY_MAX = 100;
export interface AlertOutreach extends AlertRow {
  advisory_id: string;
  advisory_version: number;
  community_id: string;
  office_id: string;
  content_revision: number;
  community_version: number;
  source: string;
  occurred_at: string;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
  applicable: boolean;
}
export interface AlertBundle {
  advisory: CanonicalAlert;
  audience: AlertAudience;
  approval_current: boolean;
  outreach: AlertOutreach[];
  outreach_history_complete: boolean;
  provider: { state: AlertProvider; delivery_proven: false };
  server_time: string;
  /**
   * Live test 24 Dec 2026: true when the signed-in person created this advisory or wrote its current wording, so another
   * person approves it (403 ADVISORY_SELF_APPROVAL). Absent on an older server.
   */
  written_by_me?: boolean;
  /**
   * Owner (28 Dec 2026): publish first, follow up after. The communities still without a follow-up: before publishing what
   * will be to do, afterwards what is still to do. A server that sends it no longer refuses Publish for them; without it
   * (an older server) each needs its follow-up before publishing.
   */
  followup_needed?: AlertFollowupNeeded[];
}
export interface AlertTask extends AlertRow {
  advisory_id: string;
  office_id: string;
  community_id: string;
  content_revision: number;
  owner_person_id: string;
  finding: string;
  action: string;
  due_on: string;
  state: 'open' | 'completed';
  completion_source: string | null;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
}
/** A staff person who may own a follow-up for a community (`GET /staff/alert-followup-owners`). */
export interface AlertOwner {
  person_id: string;
  display_name: string;
}
export interface AlertHistory extends AlertRow {
  advisory_id: string;
  action: string;
  reason: string;
  actor_user_id: string;
  acting_person_id: string;
  recorded_at: string;
  snapshot: CanonicalAlert;
}
export interface AlertDelivery extends AlertRow {
  advisory_id: string;
  office_id: string;
  content_revision: number;
  audience_fingerprint: string;
  user_id: string;
  channel: 'push' | 'sms';
  state: 'queued' | 'sending' | 'provider_accepted' | 'provider_delivered' | 'failed' | 'unknown' | 'cancelled';
  provider: 'sandbox' | SmsProvider;
  attempt_id: string;
  attempt_started_at: string;
  attempt_number: number;
  idempotency_key: string;
  requested_by_user_id: string;
  acting_person_id: string;
  provider_ref: string | null;
  accepted_at: string | null;
  delivered_at: string | null;
  error: string | null;
  retry_eligible: boolean;
  last_receipt_at: string | null;
}
export interface AlertKey {
  client_uuid: string;
  expected_version: number;
}
/** BE-17: the SMS providers send the SMS channel only; push then follows publication, not the send form. */
export type SmsProvider = 'semaphore' | 'firebase-twilio';
export type AlertProvider = 'unavailable' | 'sandbox' | SmsProvider;
export const isSmsProvider = (p: string): p is SmsProvider => p === 'semaphore' || p === 'firebase-twilio';
export interface AlertContext {
  offices: { id: string; name: string }[];
  barangays: { id: string; name: string }[];
  provider: AlertProvider;
  server_time: string;
  notice: string;
}
export const emptyAlertContent = (): AlertContent => ({
  office_id: '',
  title: '',
  authority: '',
  level: 'info',
  audience: 'communities',
  community_ids: [],
  body: '',
  protective_action: '',
  assistance: '',
  issued_at: '',
  expires_at: '',
  push_text: '',
  sms_text: '',
});
export type AdvisoryQuery = {
  state?: AlertStage;
  office_id?: string;
  level?: string;
};
/** The most advisories the server gives in one page. */
const ADVISORY_PAGE = 50;
/**
 * Every advisory the person may see, however many there are. The server lists them oldest first, so reading only the first
 * pages left out the newest: from the 126th on, a new advisory was missing from the board (25 Dec 2026). A page may come
 * short or empty and still name a next one, so it is read until there is none.
 */
export async function everyAdvisory(
  api: Pick<AlertsApi, 'list'>,
  query: AdvisoryQuery = {},
  signal?: AbortSignal,
): Promise<CanonicalAlert[]> {
  const found = new Map<string, CanonicalAlert>(),
    asked = new Set<string>();
  let cursor: string | undefined;
  do {
    const page: AlertPage<CanonicalAlert> = await api.list({ ...query, limit: ADVISORY_PAGE, cursor }, signal);
    for (const a of page.items) found.set(a.id, a);
    // A place already read ends the list, so an answer that repeats itself can't keep the page reading for ever.
    cursor = page.next_cursor && !asked.has(page.next_cursor) ? page.next_cursor : undefined;
    if (cursor) asked.add(cursor);
  } while (cursor);
  return [...found.values()];
}
/**
 * How this person wrote an advisory, by its history (the server's own rule for ADVISORY_SELF_APPROVAL): they 'made' it
 * (created it, or brought over the older one), or their edit gave it the words it has now ('changed', until someone else
 * changes them), or '' when neither.
 */
export function wroteHow(
  history: readonly Pick<AlertHistory, 'action' | 'acting_person_id' | 'snapshot'>[],
  person: string | undefined,
  revision: number,
): '' | 'made' | 'changed' {
  const mine = person ? history.filter((h) => h.acting_person_id === person) : [];
  if (mine.some((h) => h.action === 'create' || h.action === 'adopt')) return 'made';
  return mine.some((h) => h.action === 'edit' && h.snapshot.content_revision === revision) ? 'changed' : '';
}
/** At most this many advisories are read to know who wrote them (one read each, two on an older server). */
const WRITER_READS = 40;
/**
 * The advisories among `rows` that this person wrote, so someone else approves them. A list doesn't say who wrote what:
 * the advisory itself does, and on an older server its history. One that can't be read is not in the answer, so a list
 * keeps it and its own page says the rest.
 */
export async function writtenBy(
  api: Pick<AlertsApi, 'get' | 'history'>,
  rows: readonly CanonicalAlert[],
  person: string | undefined,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const mine = new Set<string>(),
    byHistory = async (a: CanonicalAlert) => {
      let cursor: string | undefined;
      do {
        const page: AlertPage<AlertHistory> = await api.history(a.id, cursor, signal);
        if (wroteHow(page.items, person, a.content_revision)) return true;
        cursor = page.next_cursor && page.next_cursor !== cursor ? page.next_cursor : undefined;
      } while (cursor);
      return false;
    },
    read = async (a: CanonicalAlert) => {
      try {
        if ((await api.get(a.id, signal)).written_by_me ?? (await byHistory(a))) mine.add(a.id);
      } catch {
        // Not known: it stays in the list.
      }
    },
    asked = rows.slice(0, WRITER_READS);
  for (let i = 0; i < asked.length; i += 6) await Promise.all(asked.slice(i, i + 6).map(read));
  return mine;
}
@Injectable({ providedIn: 'root' })
export class AlertsApi {
  private client = inject(ApiClient);
  private root = '/staff/alert-advisories';
  context(signal?: AbortSignal) {
    return this.client.get<AlertContext>('/staff/alert-context', { signal });
  }
  /** One page, oldest first (the server has no other order), so a page that needs the newest reads {@link everyAdvisory}. */
  list(query: AdvisoryQuery & { cursor?: string; limit?: number } = {}, signal?: AbortSignal) {
    return this.client.get<AlertPage<CanonicalAlert>>(this.root, { query, signal });
  }
  get(id: string, signal?: AbortSignal) {
    return this.client.get<AlertBundle>(this.root + '/' + id, { signal });
  }
  /** The advisories for the whole municipality, as anyone reads them, without an account too (see `town-advisories.ts`). */
  town(query: { cursor?: string; limit?: number }, signal?: AbortSignal) {
    return this.client.get<AlertPage<TownAdvisory>>('/public/alert-feed', { query, signal });
  }
  create(body: { client_uuid: string; content: AlertContent }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root, body, { retryUnauthorized: false, dispatchGuard });
  }
  edit(id: string, body: AlertKey & { content: AlertContent; reason?: string }, dispatchGuard?: () => boolean) {
    return this.client.patch<AlertBundle>(this.root + '/' + id, body, { retryUnauthorized: false, dispatchGuard });
  }
  review(id: string, body: AlertKey & { checks: AlertChecks; source?: string }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/review', body, { retryUnauthorized: false, dispatchGuard });
  }
  approve(id: string, body: AlertKey & { checks: AlertChecks; source?: string }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/approve', body, { retryUnauthorized: false, dispatchGuard });
  }
  decision(id: string, action: 'publish' | 'withdraw', body: AlertKey & { reason?: string }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/' + action, body, { retryUnauthorized: false, dispatchGuard });
  }
  supersede(id: string, body: AlertKey & { reason: string; replacement_id: string }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/supersede', body, { retryUnauthorized: false, dispatchGuard });
  }
  audience(id: string, signal?: AbortSignal) {
    return this.client.get<AlertAudience>(this.root + '/' + id + '/audience', { signal });
  }
  outreach(id: string, body: AlertKey & { community_id: string; source: string; occurred_at: string }, dispatchGuard?: () => boolean) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/outreach', body, { retryUnauthorized: false, dispatchGuard });
  }
  followup(
    id: string,
    body: AlertKey & { community_id: string; owner_person_id: string; finding: string; action: string; due_on: string },
    dispatchGuard?: () => boolean,
  ) {
    return this.client.post<AlertBundle>(this.root + '/' + id + '/followup', body, { retryUnauthorized: false, dispatchGuard });
  }
  tasks(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<AlertPage<AlertTask>>(this.root + '/' + id + '/followups', { query: { cursor }, signal });
  }
  complete(id: string, body: AlertKey & { advisory_expected_version: number; source: string }) {
    return this.client.post<AlertTask>('/staff/alert-followups/' + id + '/complete', body);
  }
  history(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<AlertPage<AlertHistory> & { withheld_scopes: boolean }>(this.root + '/' + id + '/history', {
      query: { cursor },
      signal,
    });
  }
  deliveries(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<AlertPage<AlertDelivery>>(this.root + '/' + id + '/deliveries', { query: { cursor }, signal });
  }
  send(id: string, body: AlertKey & { channels: ('push' | 'sms')[]; delivery_ids?: string[] }, retry = false) {
    return this.client.post<AlertSendResult>(this.root + '/' + id + (retry ? '/retry' : '/send'), body);
  }
  communities(cursor?: string, signal?: AbortSignal) {
    return this.client.get<AlertPage<AlertCommunity>>('/staff/alert-communities', { query: { cursor, limit: 50 }, signal });
  }
  community(id: string, signal?: AbortSignal) {
    return this.client.get<AlertCommunity>('/staff/alert-communities/' + id, { signal });
  }
  createCommunity(body: { client_uuid: string; data: AlertCommunityData }) {
    return this.client.post<AlertCommunity>('/staff/alert-communities', body);
  }
  editCommunity(id: string, body: AlertKey & { data: AlertCommunityData }) {
    return this.client.patch<AlertCommunity>('/staff/alert-communities/' + id, body);
  }
  members(id: string, cursor?: string, signal?: AbortSignal) {
    return this.client.get<AlertPage<AlertMember> & { total: number }>('/staff/alert-communities/' + id + '/members', {
      query: { cursor, limit: 50 },
      signal,
    });
  }
  candidates(id: string, q: string, signal?: AbortSignal) {
    return this.client.get<{ items: AlertCandidate[] }>('/staff/alert-communities/' + id + '/candidates', { query: { q }, signal });
  }
  /** BE-21: one resident's membership of one audience; their other audiences are not touched. `expected_version` is 0 for a new one. */
  member(communityId: string, userId: string, signal?: AbortSignal) {
    return this.client.get<AlertMembership>('/staff/alert-communities/' + communityId + '/members/' + userId, { signal });
  }
  setMember(communityId: string, userId: string, body: AlertKey & { provenance: AlertProvenance; active: boolean }) {
    return this.client.put<AlertMembership>('/staff/alert-communities/' + communityId + '/members/' + userId, body);
  }
  /**
   * E2E (10 Dec 2026, `listAlertFollowupOwners`): the staff who may own a follow-up for this community, sorted by name:
   * exactly the people the follow-up POST accepts as `owner_person_id`. Replaces the by-ID lookup the form used to need.
   */
  owners(community_id: string, signal?: AbortSignal) {
    return this.client.get<{ items: AlertOwner[] }>('/staff/alert-followup-owners', { query: { community_id }, signal });
  }
  target(userId: string, community_id: string, signal?: AbortSignal) {
    return this.client.get<{ user_id: string; account_id: string; display_name: string; barangay_id: string; registered: true }>(
      '/staff/alert-target-accounts/' + encodeURIComponent(userId),
      { query: { community_id }, signal },
    );
  }
}

/** Why a send left residents out (the server's `skipped` keys, BE-17), as one sentence, or '' when none were. */
const SKIPPED: Record<string, string> = {
  missing_phone: 'no mobile number',
  invalid_phone: 'mobile number is not a PH mobile',
  missing_device: 'no phone registered for push',
  preference_suppressed: 'advisories muted',
  template_paused: 'push template paused',
  already_has_attempt: 'already sent for this revision',
  current_target_unavailable: 'no longer in the audience',
  shared_phone: 'same number as another resident; texted once',
  left_audience: 'no longer in this audience; not texted',
};
export function skippedNote(skipped: Record<string, number> | null | undefined): string {
  const rows = Object.entries(skipped ?? {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${SKIPPED[k] ?? k.replace(/_/g, ' ')} (${n})`);
  return rows.length ? 'Not sent: ' + rows.join(', ') + '.' : '';
}
/** A delivery attempt's `error` in plain words (BE-17 provider and daily-cap codes); other server text is shown as it is. */
const DELIVERY_ERRORS: Record<string, string> = {
  SMS_DAILY_CAP_REACHED: 'Daily SMS limit reached; nothing was sent. It can be retried tomorrow while the advisory is current.',
  SMS_NO_VALID_NUMBER: 'Not sent: the resident has no valid PH mobile number on their profile.',
  SEMAPHORE_AUTH_REJECTED: 'Semaphore refused the API key; nothing was sent. The server settings need checking.',
  SEMAPHORE_RATE_LIMITED: 'Semaphore asked to slow down; nothing was sent. Retry in a minute.',
  SEMAPHORE_MESSAGE_FAILED: 'Semaphore marked the message failed or refunded; it was not delivered.',
  SEMAPHORE_TEST_PREFIX: 'Not sent: Semaphore drops texts that start with TEST. Reword the SMS text.',
  SMS_ONLY: 'Not sent: this provider sends text messages only.',
  ADVISORY_SEND_DEPENDENCY_CHANGED: 'Not sent: the advisory or its audience changed just before it went.',
  ADVISORY_PROVIDER_UNAVAILABLE: 'Not sent: the message service was not connected.',
  ADVISORY_CHANNEL_SUPPRESSED: 'Not sent: the resident muted advisories or has no phone registered for push.',
  SHARED_PHONE: 'Same number as another resident; texted once.',
  LEFT_AUDIENCE: 'No longer in this audience; not texted. The advisory stays in their app.',
  FIREBASE_SMS_WRITE_REFUSED: "Firebase refused the message; nothing was sent. The server's Firebase access needs checking.",
  'SEMAPHORE_REJECTED:sendername':
    'Semaphore refused the sender name; nothing was sent. The sender name must be registered with Semaphore.',
};
/** Cancelled just before it went, because whoever sent it could no longer send this advisory. */
const SENDER_LOST_ACCESS = ['ADVISORY_SENDER_REVOKED', 'NO_ACCESS', 'MISSING_ACTION', 'OUT_OF_SCOPE', 'ALERT_OFFICE_OUT_OF_SCOPE'];
const DAILY_LIMIT = 'SMS_DAILY_CAP_REACHED';
/** Cancelled for good: the number was texted for another resident, they left the audience, or the advisory ended. */
const STAYS_CANCELLED = ['SHARED_PHONE', 'LEFT_AUDIENCE', 'Advisory withdrawn or superseded'];
/**
 * A message that never went, which a new send takes up again by itself (server of 25 Dec 2026): the daily limit stopped it,
 * or it was cancelled first. An older server leaves these out of a new send; there, only a failed one can be retried.
 */
export const sendAgainTakes = (d: Pick<AlertDelivery, 'state' | 'error'>) =>
  (d.state === 'failed' && d.error === DAILY_LIMIT) || (d.state === 'cancelled' && !STAYS_CANCELLED.includes(d.error ?? ''));
/** Why a message did not go. `takenUp`: a new send takes it up again ({@link sendAgainTakes}), so it says that. */
export function deliveryReason(error: string | null, takenUp = false): string {
  if (takenUp) {
    if (error === DAILY_LIMIT)
      return 'Daily SMS limit reached; nothing was sent. Send again takes it up once the limit starts over at midnight.';
    const why = error ? deliveryReason(error).replace(/([^.])$/, '$1.') : 'Not sent.';
    // These two stay out until the resident's number, phone or setting changes.
    const first = error === 'SMS_NO_VALID_NUMBER' || error === 'ADVISORY_CHANNEL_SUPPRESSED';
    return why + (first ? ' Once that changes, Send again takes it up.' : ' Send again takes it up.');
  }
  if (!error) return 'No failure recorded';
  if (SENDER_LOST_ACCESS.includes(error)) return 'Not sent: the sender lost access before it went.';
  if (DELIVERY_ERRORS[error]) return DELIVERY_ERRORS[error];
  if (error.startsWith('SEMAPHORE_REJECTED')) {
    const fields = error
      .split(':')[1]
      ?.split(',')
      .map((f) => (f === 'message' ? 'text' : f))
      .join(', ');
    return `Semaphore refused the message${fields ? ' (' + fields + ')' : ''}; nothing was sent.`;
  }
  return error;
}
