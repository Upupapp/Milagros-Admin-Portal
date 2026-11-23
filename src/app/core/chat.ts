import { ApiError, describeError, FieldLabels } from './api-client';
import { MONTHS } from './dates';

/**
 * Request chat (FE-12), the staff side: one conversation per Dokyu request or Tulong application, between the
 * resident and the office staff who can open that request. The shapes are the shared contract's (BE-10 / FE-12 /
 * MB-13, `/api/v1`); the sample-data build keeps the same shapes in `chat-sample.ts`. Since 23 Nov 2026 a Sakuna
 * incident report a resident filed in the app has the same chat (`kind` `incident`, API builds only): the same shapes,
 * with the report's id in `request_id`, under `/staff/command-incidents/:id/chat`.
 */

export type ChatFrom = 'resident' | 'staff' | 'auto';

export interface ChatPhoto {
  file_id: string;
  url: string;
  width?: number;
  height?: number;
}

export interface ChatMessage {
  id: string;
  request_id: string;
  from: ChatFrom;
  /** Staff: their role label ("MSWDO Staff 2"); auto: "Automatic reply"; resident: their label. */
  author_label: string;
  /** 1 to 2000 characters after trimming; `null` only when a photo is sent. */
  body: string | null;
  photo: ChatPhoto | null;
  at: string;
  client_uuid: string | null;
}

export interface ChatState {
  open: boolean;
  /** When an open chat becomes read only (30 days after the request closed); `null` while there is no date yet. */
  closes_at: string | null;
  closed_reason: 'request_closed' | null;
}

export interface ChatRequest {
  request_id: string;
  reference: string;
  type_name: string;
  kind: string;
  status: string;
  office_name: string;
}

/** `GET /staff/requests/:id/chat`. */
export interface StaffChatThread {
  request: ChatRequest;
  state: ChatState;
  /** Oldest first. All of them without `after`; only the newer ones with it. */
  messages: ChatMessage[];
  /** More messages follow (500 at a time): ask again with `after` set to the last id. */
  has_more?: boolean;
  resident_read_up_to: string | null;
  /** The server's answer to "may this person reply here" (BE-10): false for View only, or a municipal service seen by barangay staff. */
  can_reply?: boolean;
}

export interface ChatLast {
  from: ChatFrom;
  body_preview: string | null;
  has_photo: boolean;
  at: string;
}

/** One row of `GET /staff/request-chats`. */
export interface StaffChatRow extends ChatRequest {
  barangay: string;
  applicant_label: string;
  last_message: ChatLast | null;
  unread_count: number;
  state: ChatState;
  can_reply?: boolean;
}

export interface StaffChatList {
  items: StaffChatRow[];
  unread_total: number;
}

export interface QuickReply {
  id: string;
  office: string;
  title: string;
  body: string;
  version: number;
}

/** `GET /staff/chat-quick-replies`: the office's replies, and each office asked for with whether the person may edit its tools. */
export interface QuickReplyList {
  items: QuickReply[];
  offices?: { office: string; can_edit: boolean }[];
}

/** One open day. `day` is 1 (Monday) to 7 (Sunday); a day that is not listed is closed. */
export interface OpenDay {
  day: number;
  open: string;
  close: string;
}

export interface AutoReply {
  enabled: boolean;
  message: string;
  hours: { tz: 'Asia/Manila'; days: OpenDay[] };
  /** True until a person saves the office's real hours: the default hours are a sample. */
  sample: boolean;
}

export interface ChatSettings {
  office: string;
  auto_reply: AutoReply;
  /** 0 until the first save. */
  version: number;
}

export interface ChatPost {
  client_uuid: string;
  body?: string;
  file_id?: string;
}

/** The queues whose requests have a chat, by tab. */
export const CHAT_QUEUES = { dokyu: 'request-queue', tulong: 'applications' } as const;
export type ChatKind = keyof typeof CHAT_QUEUES;
export const isChatKind = (k: string): k is ChatKind => k === 'dokyu' || k === 'tulong';
/** A Sakuna incident report's chat (the list rows' `kind`). */
export const INCIDENT_KIND = 'incident';
/** The office incident report chats answer for (the contract's `office_name` for app reports): its chat tools in Chat settings. */
export const INCIDENT_OFFICE = 'Municipal Disaster Risk Reduction Management Office';
/** Where an incident report's chat is: its Chat screen in Command & response. */
const INCIDENT_CHAT_PATH = '/sakuna/command-and-response/chat';

export const BODY_MAX = 2000;
export const MAX_QUICK_REPLIES = 30;
export const TITLE_MAX = 60;
/** How often an open chat asks for new messages. */
export const POLL_MS = 10_000;
/** How long a chat stays open after its request is closed (owner decision 2, 12 Nov 2026). */
export const CLOSE_AFTER_DAYS = 30;

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The contract's defaults: Monday to Friday, 8:00 to 17:00, Manila time. A sample until the office confirms. */
export function defaultHours(): AutoReply['hours'] {
  return { tz: 'Asia/Manila', days: [1, 2, 3, 4, 5].map((day) => ({ day, open: '08:00', close: '17:00' })) };
}

/** A new idempotency key for one message. The same key is sent again when that message is retried. */
export function newClientUuid(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

/**
 * The same rule as the server's `looksLikeFullId`: five or more digits once digit groups joined by spaces or dashes
 * are put together. Calendar dates are ignored.
 */
export function looksLikeFullId(text: string): boolean {
  const noDates = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  return /\d{5,}/.test(noDates.replace(/(\d)[\s-]+(?=\d)/g, '$1'));
}

/** Manila calendar parts of a timestamp, the same on every device. */
function manila(iso: string): { y: number; m: number; d: number; time: string } | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(t);
  const g = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return { y: +g('year'), m: +g('month'), d: +g('day'), time: g('hour') + ':' + g('minute') + ' ' + g('dayPeriod') };
}

/** "9:12 AM", Manila time. */
export function chatTime(iso: string): string {
  return manila(iso)?.time ?? '';
}

/** The Manila calendar day of a timestamp, as YYYY-MM-DD, for grouping messages by day. */
export function chatDay(iso: string): string {
  const p = manila(iso);
  return p ? p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0') : '';
}

/** "Today", "Yesterday", or "Mon 9 Nov 2026": the separator above each day's messages. */
export function dayLabel(day: string, now = new Date()): string {
  const today = chatDay(now.toISOString());
  const yesterday = chatDay(new Date(now.getTime() - 86_400_000).toISOString());
  if (day === today) return 'Today';
  if (day === yesterday) return 'Yesterday';
  const [y, m, d] = day.split('-').map(Number);
  if (!y) return '';
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd] + ' ' + d + ' ' + MONTHS[m - 1] + ' ' + y;
}

/** The time on an inbox row: "9:12 AM" today, "Yesterday", or "9 Nov". */
export function rowTime(iso: string, now = new Date()): string {
  const day = chatDay(iso);
  if (!day) return '';
  const label = dayLabel(day, now);
  if (label === 'Today') return chatTime(iso);
  if (label === 'Yesterday') return label;
  const [, m, d] = day.split('-').map(Number);
  return d + ' ' + MONTHS[m - 1];
}

/** The messages grouped by their Manila day, oldest first. */
export function byDay(messages: ChatMessage[], now = new Date()): { day: string; label: string; messages: ChatMessage[] }[] {
  const out: { day: string; label: string; messages: ChatMessage[] }[] = [];
  for (const m of messages) {
    const day = chatDay(m.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.messages.push(m);
    else out.push({ day, label: dayLabel(day, now), messages: [m] });
  }
  return out;
}

/** New messages after a poll join the list once each, in time order. */
export function mergeMessages(have: ChatMessage[], more: ChatMessage[]): ChatMessage[] {
  if (!more.length) return have;
  const seen = new Set(have.map((m) => m.id));
  const add = more.filter((m) => !seen.has(m.id));
  if (!add.length) return have;
  return [...have, ...add].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * Where a chat row leads: the request's own page, opened on its Chat tab; an incident report's Chat screen in Command &
 * response (by the report's id: the command routes take the id, not the IR- reference).
 */
export function chatLink(kind: string, reference: string, id = reference): { commands: string[]; query: Record<string, string> } {
  if (kind === INCIDENT_KIND) return { commands: [INCIDENT_CHAT_PATH, id], query: {} };
  return { commands: ['/requests', kind, reference], query: { panel: 'chat' } };
}

/** The visible labels of the chat forms, for a `VALIDATION_FAILED` that names its field. */
export const MESSAGE_LABELS: FieldLabels = { '/body': 'Message', '/file_id': 'Photo' };
export const QUICK_REPLY_LABELS: FieldLabels = { '/title': 'Title', '/body': 'Reply text', '/office': 'Office' };
export const SETTINGS_LABELS: FieldLabels = {
  '/auto_reply/message': 'Automatic reply',
  '/auto_reply/hours/days': 'Office hours',
  '/auto_reply/hours/days/*/open': 'Opening time, row {n}',
  '/auto_reply/hours/days/*/close': 'Closing time, row {n}',
  '/auto_reply/enabled': 'Send an automatic reply',
};

/** What a person reads when a chat call fails. Codes first; the shared copy otherwise. */
const CHAT_COPY: Record<string, string> = {
  CHAT_CLOSED: 'This chat is closed, so no more messages can be sent. The request was closed more than 30 days ago.',
  FULL_ID_NOT_ALLOWED: 'Do not send a full ID number in the chat. Ask the resident to show the ID at the office instead.',
  MISSING_ACTION: 'Replying here needs the Process, Approve or Release action on this service, which your access does not include.',
  WRONG_LEVEL: 'The municipal office handles this service. Barangay staff can read its chat but not reply.',
  QUICK_REPLY_LIMIT: 'This office already has 30 quick replies. Delete one before adding another.',
  VERSION_CONFLICT: 'Someone else changed this while you were editing. The latest version is shown; make your change again.',
  STALE: 'Someone else changed this while you were editing. The latest version is shown; make your change again.',
};

/** The same, where an incident report's chat says something else (Command & response's Respond, a report, no resident). */
const INCIDENT_COPY: Record<string, string> = {
  CHAT_CLOSED: 'This chat is closed, so no more messages can be sent. The report was closed more than 30 days ago.',
  MISSING_ACTION: 'Replying here needs the Respond action on Command & response, which your access does not include.',
  NO_RESIDENT_ACCOUNT: 'This report has no resident account, so there is no one to send a message to.',
};

export function chatError(e: unknown, labels?: FieldLabels, kind?: string): string {
  if (e instanceof ApiError && kind === INCIDENT_KIND && INCIDENT_COPY[e.code]) return INCIDENT_COPY[e.code];
  if (e instanceof ApiError && CHAT_COPY[e.code]) return CHAT_COPY[e.code];
  return describeError(e, labels);
}

/** A 409 that means someone else saved first. */
export function isVersionConflict(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'VERSION_CONFLICT' || e.code === 'STALE');
}

/** True when sending again with the same client_uuid is safe and useful: the reply was lost, or the server failed. */
export function isRetryable(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.code === 'RATE_LIMITED';
}

/** "Sent a photo" or the first words of a message, for a row. */
export function previewOf(last: ChatLast | null): string {
  if (!last) return 'No messages yet';
  const who = last.from === 'staff' ? 'Office: ' : last.from === 'auto' ? 'Automatic reply: ' : '';
  return who + (last.body_preview || (last.has_photo ? 'Sent a photo' : ''));
}

/** The office hours in one line: "Mon to Fri, 8:00 AM to 5:00 PM". */
export function hoursLine(days: OpenDay[]): string {
  if (!days.length) return 'No open days';
  const short = (d: number) => DAY_NAMES[d - 1]?.slice(0, 3) ?? '';
  const t = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return ((h + 11) % 12) + 1 + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
  };
  const same = days.every((d) => d.open === days[0].open && d.close === days[0].close);
  const sorted = [...days].sort((a, b) => a.day - b.day);
  const run = sorted.every((d, i) => i === 0 || d.day === sorted[i - 1].day + 1);
  if (same && run && sorted.length > 1)
    return short(sorted[0].day) + ' to ' + short(sorted[sorted.length - 1].day) + ', ' + t(days[0].open) + ' to ' + t(days[0].close);
  return sorted.map((d) => short(d.day) + ' ' + t(d.open) + ' to ' + t(d.close)).join('; ');
}

/** "HH:MM" from 00:00 to 23:59. */
export const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
