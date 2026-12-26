import { Injectable, inject, signal } from '@angular/core';
import { AccessService, Person, can, canOpenSub, canReplyChat, worksItem } from './access';
import { ApiError } from './api-client';
import {
  BODY_MAX,
  CHAT_QUEUES,
  CLOSE_AFTER_DAYS,
  ChatKind,
  ChatMessage,
  ChatPost,
  ChatSettings,
  ChatState,
  MAX_QUICK_REPLIES,
  QuickReply,
  QuickReplyList,
  StaffChatList,
  StaffChatRow,
  StaffChatThread,
  TITLE_MAX,
  defaultHours,
  isTime,
  looksLikeFullId,
  newClientUuid,
} from './chat';
import { TAB_ITEMS } from './nav';
import { PageData } from './page-data';
import { pageFor } from './pages';
import { load, save } from './persist';
import { RequestRecord, RequestStore, appealDeadline } from './request-store';
import { roleByKey } from './roles';
import { ServiceStore } from './service-store';

/**
 * Request chat in the sample-data build (`production` and `development` configurations): the same shapes and
 * rules as the server, on sample requests, saved in this browser through `core/persist.ts`. Nothing is sent to a
 * resident. The conversations are synthetic; staff are named by role.
 */

/**
 * Each Dokyu and Tulong item's office, as the mobile app's catalogue lists it (Milagros-Mobile `lib/services/mock_catalog.dart`),
 * spelled as `roles.ts` names the office wherever it lists one (standards batch 2, 6 Dec 2026).
 */
const OFFICE_OF_ITEM: Record<string, string> = {
  'Barangay Clearance': 'Barangay Hall',
  'Brgy Business Clearance': 'Barangay Hall',
  'Brgy Certification': 'Barangay Hall',
  'First Time Job Seeker': 'Barangay Hall',
  'Late Birth brgy cert': 'Barangay Hall',
  'Death registration brgy cert': 'Barangay Hall',
  Residency: 'Civil Registrar',
  Indigency: 'Municipal Social Welfare and Development Office',
  'Live Birth copy': "Municipal Civil Registrar's Office",
  'Death Certificate copy': "Municipal Civil Registrar's Office",
  'Marriage License': "Municipal Civil Registrar's Office",
  'Marriage Certificate copy': "Municipal Civil Registrar's Office",
  'Delayed Birth': "Municipal Civil Registrar's Office",
  'Delayed Death': "Municipal Civil Registrar's Office",
  'Fetal Death': "Municipal Civil Registrar's Office",
  Cedula: "Municipal Treasurer's Office",
  'RPT Clearance': "Municipal Treasurer's Office",
  'Business Permit (New)': 'Business Permits and Licensing Office',
  'Locational Clearance': "Municipal Planning & Development Coordinator's Office",
  'Senior Citizen ID': 'Office for Senior Citizens Affairs',
  'Pet Registration': "Municipal Agriculture's Office",
  'Medical AICS': 'Municipal Social Welfare and Development Office',
  'Burial AICS': 'Municipal Social Welfare and Development Office',
  'Financial AICS': 'Municipal Social Welfare and Development Office',
  // Kim, 25 Dec 2026: Educational Assistance is handled by the MSWDO.
  'Educational AICS': 'Municipal Social Welfare and Development Office',
  'Food AICS': 'Municipal Disaster Risk Reduction Management Office',
  'Social Pension': 'Office for Senior Citizens Affairs',
  'Solo Parent': 'Municipal Social Welfare and Development Office',
  ERPAT: 'Municipal Social Welfare and Development Office',
  'PWD Registration': 'Persons with Disability Affairs Office',
  TUPAD: 'Public Employment Service Office',
  TESDA: 'Public Employment Service Office',
};

const MSWDO = 'Municipal Social Welfare and Development Office';
const DEFAULT_MESSAGE = 'Thank you for your message. The office is closed right now. Staff will reply during office hours.';
const CLOSED_STATUSES = ['Released', 'Completed', 'Cancelled'];
const KEY = 'request-chats.v1';
const DAY = 86_400_000;

interface Thread {
  kind: ChatKind;
  ref: string;
  messages: ChatMessage[];
  staffReadUpTo: string | null;
  residentReadUpTo: string | null;
  /** Sample rows have no date for their closing: when the request was closed, for a seeded closed chat. */
  closedAt?: string;
}

interface Saved {
  threads: Record<string, Thread>;
  replies: Record<string, QuickReply[]>;
  settings: Record<string, ChatSettings>;
}

/** A Manila time of day a number of days ago, as an ISO timestamp. */
function manilaAt(daysAgo: number, hh: number, mm: number, now = Date.now()): string {
  const local = new Date(now + 8 * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysAgo, hh - 8, mm)).toISOString();
}
/** The oldest of the sample's "minutes ago" messages (DOK-2026-1188), in minutes. */
const RECENT_SPAN = 250;
/**
 * A message from a few minutes ago that belongs to today in Manila. The story reads "Today" at any hour: early in the
 * Manila day (the date turns at 16:00 UTC) the recent messages are drawn closer together, in the same order, so none
 * of them falls before Manila midnight under "Yesterday", beside the messages meant to be yesterday's.
 */
function minutesAgo(n: number, now = Date.now()): string {
  const sinceMidnight = Math.max(0, now - Date.parse(manilaAt(0, 0, 0, now)));
  const scale = Math.min(1, sinceMidnight / (RECENT_SPAN * 60_000));
  return new Date(now - Math.round(n * 60_000 * scale)).toISOString();
}

/** A synthetic picture for a sample photo message: there is no file behind it. */
export const SAMPLE_PHOTO = 'sample-photo';

/** The sample conversations: synthetic residents, staff by role, times counted back from now. */
export function sampleChats(now = Date.now()): Saved {
  let n = 0;
  const msg = (ref: string, from: ChatMessage['from'], author: string, at: string, body: string | null, photo = false): ChatMessage => ({
    id: 'sample-msg-' + ++n,
    request_id: ref,
    from,
    author_label: author,
    body,
    at,
    client_uuid: from === 'auto' ? null : 'sample-uuid-' + n,
    photo: photo ? { file_id: SAMPLE_PHOTO + '-' + n, url: '', width: 640, height: 480 } : null,
  });
  const r8 = 'Sample Resident 08',
    r9 = 'Sample Resident 09',
    r4 = 'Sample Resident 04';
  const t236 = [
    msg(
      'TUL-2026-0236',
      'resident',
      r8,
      manilaAt(2, 19, 42, now),
      'Good evening po. I applied for Burial AICS for my father. Do I need to bring the original death certificate?',
    ),
    msg('TUL-2026-0236', 'auto', 'Automatic reply', manilaAt(2, 19, 42, now), DEFAULT_MESSAGE),
    msg(
      'TUL-2026-0236',
      'staff',
      'MSWDO Staff 2',
      manilaAt(1, 9, 12, now),
      'Good morning po. Yes, please bring the original when you claim the assistance. The copy you uploaded is enough for checking.',
    ),
    msg('TUL-2026-0236', 'resident', r8, manilaAt(1, 9, 31, now), 'Here is a clearer photo of the funeral contract po.', true),
    msg(
      'TUL-2026-0236',
      'staff',
      'MSWDO Staff 2',
      manilaAt(1, 9, 40, now),
      'Thank you. A photo sent in the chat is not added to your requirements. If a requirement needs replacing, use Replace on your request in the app.',
    ),
    msg('TUL-2026-0236', 'resident', r8, minutesAgo(40, now), 'Salamat po. How many days before it is released?'),
  ];
  const t241 = [
    msg(
      'TUL-2026-0241',
      'resident',
      r9,
      minutesAgo(95, now),
      'Hello po. Is a medical certificate from the RHU okay, or does it have to be from the hospital?',
    ),
    msg('TUL-2026-0241', 'resident', r9, minutesAgo(94, now), null, true),
  ];
  const t231 = [
    msg(
      'TUL-2026-0231',
      'staff',
      'MSWDO Staff 1',
      manilaAt(3, 14, 5, now),
      'Good afternoon. The hospital bill in your upload is hard to read. Please use Replace on that requirement in the app.',
    ),
    msg('TUL-2026-0231', 'resident', r4, manilaAt(3, 15, 20, now), 'Okay po, I will upload it again tonight.'),
  ];
  const d192 = [
    msg('DOK-2026-1192', 'resident', r8, manilaAt(1, 16, 10, now), 'Good afternoon po. What purpose should I write for a scholarship?'),
    msg(
      'DOK-2026-1192',
      'staff',
      'MSWDO Staff 2',
      manilaAt(1, 16, 25, now),
      'Good afternoon. Write "Scholarship application" as the purpose. We will check your request tomorrow morning.',
    ),
  ];
  const d188 = [msg('DOK-2026-1188', 'resident', r9, minutesAgo(250, now), 'Hi po, my request says Under Review. What do I need to fix?')];
  const t198 = [
    msg('TUL-2026-0198', 'resident', r9, manilaAt(46, 10, 0, now), 'Good morning po. Is my burial assistance ready?'),
    msg(
      'TUL-2026-0198',
      'staff',
      'MSWDO Staff 2',
      manilaAt(46, 10, 20, now),
      'Good morning. Yes, it is ready for release. Please bring a valid ID when you come to the office.',
    ),
    msg('TUL-2026-0198', 'resident', r9, manilaAt(41, 11, 0, now), 'Received po. Thank you very much.'),
  ];
  const thread = (
    kind: ChatKind,
    ref: string,
    messages: ChatMessage[],
    staffRead: number,
    residentRead: number,
    closedAt?: string,
  ): Thread => ({
    kind,
    ref,
    messages,
    staffReadUpTo: staffRead >= 0 ? messages[staffRead].id : null,
    residentReadUpTo: residentRead >= 0 ? messages[residentRead].id : null,
    ...(closedAt ? { closedAt } : {}),
  });
  const reply = (id: number, office: string, title: string, body: string): QuickReply => ({
    id: 'sample-qr-' + id,
    office,
    title,
    body,
    version: 1,
  });
  return {
    threads: {
      'tulong/TUL-2026-0236': thread('tulong', 'TUL-2026-0236', t236, 4, 4),
      'tulong/TUL-2026-0241': thread('tulong', 'TUL-2026-0241', t241, -1, -1),
      'tulong/TUL-2026-0231': thread('tulong', 'TUL-2026-0231', t231, 1, 0),
      'dokyu/DOK-2026-1192': thread('dokyu', 'DOK-2026-1192', d192, 1, 1),
      'dokyu/DOK-2026-1188': thread('dokyu', 'DOK-2026-1188', d188, -1, -1),
      'tulong/TUL-2026-0198': thread('tulong', 'TUL-2026-0198', t198, 2, 2, manilaAt(40, 15, 0, now)),
    },
    replies: {
      [MSWDO]: [
        reply(1, MSWDO, 'Received', 'Thank you. We received your message and will check your application today.'),
        reply(2, MSWDO, 'Bring the original', 'Please bring the original document when you come to the office so we can check it.'),
        reply(
          3,
          MSWDO,
          'Replacing a requirement',
          'To replace a requirement, open your request in the app and use Replace on that requirement. A photo sent in this chat is not added to your requirements.',
        ),
        reply(
          4,
          MSWDO,
          'Still being checked',
          'Your request is still being checked. You will get a notice in the app when its status changes.',
        ),
      ],
      'Barangay Hall': [
        reply(5, 'Barangay Hall', 'Received', 'Thank you. We received your message and will check your request today.'),
        reply(
          6,
          'Barangay Hall',
          'Ready for pickup',
          'Your document is ready. Please bring a valid ID when you pick it up at the barangay hall.',
        ),
      ],
    },
    settings: {
      // Switched on for the sample conversation's automatic reply; the hours are still the sample ones, never saved (version 0).
      [MSWDO]: { office: MSWDO, auto_reply: { enabled: true, message: DEFAULT_MESSAGE, hours: defaultHours(), sample: true }, version: 0 },
    },
  };
}

function loadSaved(): Saved {
  const v = load<Saved | null>(KEY, null);
  if (v && typeof v === 'object' && v.threads && v.replies && v.settings) return v;
  return sampleChats();
}

/** A sample-mode refusal, in the server's error shape. */
const refuse = (status: number, code: string, details?: unknown) => new ApiError(status, code, code, details);

/**
 * When a sample chat closes: 30 days after its request was Released, Completed or Cancelled, or after a rejection
 * became final (the appeal was denied, or the 30 days to appeal passed). Open while an appeal is possible or pending.
 */
function sampleChatState(status: string, rec: RequestRecord | undefined, closedAt: string | undefined, now = Date.now()): ChatState {
  const lastIso = (s: string) => [...(rec?.history ?? [])].reverse().find((h) => h.status === s)?.iso;
  let since: string | undefined;
  if (CLOSED_STATUSES.includes(status)) since = lastIso(status) ?? closedAt;
  else if (status === 'Rejected') {
    if (rec?.appeal?.state === 'Denied') since = lastIso('Rejected') ?? closedAt;
    else if (!rec?.appeal) {
      const last = rec ? appealDeadline(rec) : '';
      since = last ? new Date(last + 'T23:59:59+08:00').toISOString() : closedAt;
    }
  }
  if (!since) return { open: true, closes_at: null, closed_reason: null };
  const closes = new Date(new Date(since).getTime() + CLOSE_AFTER_DAYS * DAY).toISOString();
  const open = now < new Date(closes).getTime();
  return { open, closes_at: closes, closed_reason: open ? null : 'request_closed' };
}

@Injectable({ providedIn: 'root' })
export class ChatSample {
  private readonly access = inject(AccessService);
  private readonly data = inject(PageData);
  private readonly requests = inject(RequestStore);
  private readonly services = inject(ServiceStore);
  private readonly saved = signal<Saved>(loadSaved());

  /** The office a request's item belongs to: a service made in the portal names its own; the app's catalogue the rest. */
  officeOf(kind: string, item: string): string {
    return this.services.byName(kind, item)?.office || OFFICE_OF_ITEM[item] || (kind === 'tulong' ? MSWDO : 'Barangay Hall');
  }

  /**
   * Who handles an item's requests: a service made in the portal says; otherwise the barangay documents (and anything
   * the Barangay Hall issues) are worked at the barangay, the rest by the municipal office, as the server's catalogue does.
   */
  handledBy(kind: string, item: string): 'barangay' | 'lgu' {
    const made = this.services.byName(kind, item);
    if (made) return made.handledBy;
    const barangayDocs = (TAB_ITEMS['dokyu'] ?? []).find((g) => g.group === 'Barangay')?.items ?? [];
    return kind === 'dokyu' && (barangayDocs.includes(item) || OFFICE_OF_ITEM[item] === 'Barangay Hall') ? 'barangay' : 'lgu';
  }

  /** The server's "wrong level": a barangay role on a service the municipal office handles reads its chat but does not reply. */
  private wrongLevel(me: Person, kind: string, item: string): boolean {
    return this.handledBy(kind, item) === 'lgu' && !me.superAdmin && roleByKey(me.roleKey ?? '')?.group === 'Barangay';
  }

  /** A request the person can open, from its queue (already limited to their barangays and items). */
  private find(ref: string): { kind: ChatKind; item: string; resident: string; barangay: string; status: string } | null {
    for (const kind of ['dokyu', 'tulong'] as ChatKind[]) {
      const p = pageFor(kind, CHAT_QUEUES[kind]);
      if (!p?.cols) continue;
      const col = (k: string) => p.cols!.findIndex((c) => c.key === k);
      const row = this.data.rows(kind, CHAT_QUEUES[kind]).find((r) => String(r.cells[col('ref')]) === ref);
      if (row) {
        const g = (k: string) => String(row.cells[col(k)]);
        return { kind, item: g('item'), resident: g('resident'), barangay: g('barangay'), status: g('status') };
      }
    }
    return null;
  }

  private open(ref: string) {
    const found = this.find(ref);
    if (!found) throw refuse(404, 'NOT_FOUND');
    const key = found.kind + '/' + ref;
    const thread = this.saved().threads[key];
    const state = sampleChatState(found.status, this.requests.find(found.kind, ref), thread?.closedAt);
    return { ...found, key, thread, state, office: this.officeOf(found.kind, found.item) };
  }

  private unread(t: Thread): number {
    const at = t.staffReadUpTo ? t.messages.findIndex((m) => m.id === t.staffReadUpTo) : -1;
    return t.messages.slice(at + 1).filter((m) => m.from === 'resident').length;
  }

  list(filter: 'all' | 'unread'): StaffChatList {
    const items: StaffChatRow[] = [];
    for (const t of Object.values(this.saved().threads)) {
      if (!t.messages.length) continue;
      let o;
      try {
        o = this.open(t.ref);
      } catch {
        continue; // outside the person's barangays or items
      }
      const last = t.messages[t.messages.length - 1];
      items.push({
        request_id: t.ref,
        reference: t.ref,
        type_name: o.item,
        kind: o.kind,
        status: o.status,
        office_name: o.office,
        barangay: o.barangay,
        applicant_label: o.resident,
        last_message: { from: last.from, body_preview: last.body ? last.body.slice(0, 120) : null, has_photo: !!last.photo, at: last.at },
        unread_count: this.unread(t),
        state: o.state,
        can_reply: this.replies(o.kind, o.item),
      });
    }
    items.sort((a, b) => (a.last_message!.at < b.last_message!.at ? 1 : -1));
    const unread_total = items.reduce((s, r) => s + r.unread_count, 0);
    return { items: filter === 'unread' ? items.filter((r) => r.unread_count > 0) : items, unread_total };
  }

  thread(ref: string, after?: string | null): StaffChatThread {
    const o = this.open(ref);
    const all = o.thread?.messages ?? [];
    const from = after ? all.findIndex((m) => m.id === after) + 1 : 0;
    return {
      request: { request_id: ref, reference: ref, type_name: o.item, kind: o.kind, status: o.status, office_name: o.office },
      state: o.state,
      messages: structuredClone(all.slice(from)),
      has_more: false,
      resident_read_up_to: o.thread?.residentReadUpTo ?? null,
      can_reply: this.replies(o.kind, o.item),
    };
  }

  private replies(kind: string, item: string): boolean {
    const me = this.access.current();
    return canReplyChat(me, kind, item, this.wrongLevel(me, kind, item));
  }

  send(ref: string, post: ChatPost): ChatMessage {
    const o = this.open(ref);
    const me = this.access.current();
    if (this.wrongLevel(me, o.kind, o.item)) throw refuse(403, 'WRONG_LEVEL');
    if (!this.replies(o.kind, o.item)) throw refuse(403, 'MISSING_ACTION');
    if (!o.state.open) throw refuse(409, 'CHAT_CLOSED');
    const same = o.thread?.messages.find((m) => m.client_uuid === post.client_uuid);
    if (same) return structuredClone(same);
    const body = (post.body ?? '').trim();
    if (!body) throw refuse(400, 'VALIDATION_FAILED', [{ path: '/body', message: 'Write a message or add a photo' }]);
    if (body.length > BODY_MAX)
      throw refuse(400, 'VALIDATION_FAILED', [
        { path: '/body', message: 'Too big: expected string to have <=' + BODY_MAX + ' characters' },
      ]);
    if (looksLikeFullId(body)) throw refuse(400, 'FULL_ID_NOT_ALLOWED');
    const m: ChatMessage = {
      id: 'local-' + newClientUuid(),
      request_id: ref,
      from: 'staff',
      author_label: me.name,
      body,
      photo: null,
      at: new Date().toISOString(),
      client_uuid: post.client_uuid,
    };
    const thread: Thread = o.thread ?? { kind: o.kind, ref, messages: [], staffReadUpTo: null, residentReadUpTo: null };
    this.put({ ...thread, messages: [...thread.messages, m], staffReadUpTo: m.id });
    return structuredClone(m);
  }

  /** Only someone who can reply moves the office's read marker; for anyone else it is accepted and changes nothing. */
  read(ref: string, upTo: string) {
    const o = this.open(ref);
    if (!o.thread || !this.replies(o.kind, o.item)) return;
    const at = o.thread.messages.findIndex((m) => m.id === upTo);
    const was = o.thread.staffReadUpTo ? o.thread.messages.findIndex((m) => m.id === o.thread!.staffReadUpTo) : -1;
    if (at > was) this.put({ ...o.thread, staffReadUpTo: upTo });
  }

  /** Every office that runs a Dokyu or Tulong item, with its items and who handles each. */
  private officeItems(): Map<string, { kind: ChatKind; item: string; handled: 'barangay' | 'lgu' }[]> {
    const out = new Map<string, { kind: ChatKind; item: string; handled: 'barangay' | 'lgu' }[]>();
    for (const kind of ['dokyu', 'tulong'] as ChatKind[]) {
      for (const item of (TAB_ITEMS[kind] ?? []).flatMap((g) => g.items)) {
        const office = this.officeOf(kind, item);
        const list = out.get(office) ?? out.set(office, []).get(office)!;
        list.push({ kind, item, handled: this.handledBy(kind, item) });
      }
    }
    return out;
  }

  /**
   * The server's rule (BE-10 `officeAccess`): an office's tools are read with View on one of its items, and edited with a
   * working action on a service the office handles itself (all its items, when it handles none at the municipal level).
   */
  officeAccess(office: string, me: Person = this.access.current()): { view: boolean; edit: boolean } {
    const items = this.officeItems().get(office) ?? [];
    const own = items.some((i) => i.handled === 'lgu') ? items.filter((i) => i.handled === 'lgu') : items;
    // Only items in a queue the person opens count (owner, 23 Nov 2026: no access to a service, no chats of it).
    const opens = (i: { kind: ChatKind }) => canOpenSub(me, i.kind, CHAT_QUEUES[i.kind]);
    return {
      view: items.some((i) => opens(i) && can(me, i.kind, i.item, 'View')),
      edit: own.some((i) => opens(i) && worksItem(me, i.kind, i.item)),
    };
  }

  /** Offices whose chat tools this person may change. */
  offices(me: Person = this.access.current()): string[] {
    return [...this.officeItems().keys()].filter((o) => this.officeAccess(o, me).edit).sort();
  }

  private manage(office: string) {
    if (!this.officeItems().has(office)) throw refuse(404, 'NOT_FOUND');
    if (!this.officeAccess(office).edit) throw refuse(403, 'MISSING_ACTION');
  }

  quickReplies(office: string): QuickReplyList {
    if (!this.officeAccess(office).view) throw refuse(403, 'NO_ACCESS');
    return { items: structuredClone(this.saved().replies[office] ?? []), offices: [{ office, can_edit: this.officeAccess(office).edit }] };
  }

  addQuickReply(office: string, title: string, body: string): QuickReply {
    this.manage(office);
    const list = this.saved().replies[office] ?? [];
    if (list.length >= MAX_QUICK_REPLIES) throw refuse(409, 'QUICK_REPLY_LIMIT');
    this.check(title, body);
    const r: QuickReply = { id: 'local-qr-' + newClientUuid(), office, title: title.trim(), body: body.trim(), version: 1 };
    this.setReplies(office, [...list, r]);
    return structuredClone(r);
  }

  editQuickReply(id: string, change: { title?: string; body?: string; expected_version: number }): QuickReply {
    const [office, list, r] = this.reply(id);
    this.manage(office);
    if (r.version !== change.expected_version) throw refuse(409, 'VERSION_CONFLICT');
    const next = { ...r, title: (change.title ?? r.title).trim(), body: (change.body ?? r.body).trim(), version: r.version + 1 };
    this.check(next.title, next.body);
    this.setReplies(
      office,
      list.map((x) => (x.id === id ? next : x)),
    );
    return structuredClone(next);
  }

  deleteQuickReply(id: string, expectedVersion: number) {
    const [office, list, r] = this.reply(id);
    this.manage(office);
    if (r.version !== expectedVersion) throw refuse(409, 'VERSION_CONFLICT');
    this.setReplies(
      office,
      list.filter((x) => x.id !== id),
    );
  }

  settings(office: string): ChatSettings {
    if (!this.officeAccess(office).view) throw refuse(403, 'NO_ACCESS');
    // Until someone saves them, as on the server: off, with the default hours as a sample, version 0.
    return structuredClone(
      this.saved().settings[office] ?? {
        office,
        auto_reply: { enabled: false, message: DEFAULT_MESSAGE, hours: defaultHours(), sample: true },
        version: 0,
      },
    );
  }

  saveSettings(
    s: { office: string; auto_reply: { enabled: boolean; message: string; hours: ChatSettings['auto_reply']['hours'] } },
    expectedVersion: number,
  ): ChatSettings {
    this.manage(s.office);
    const now = this.settings(s.office);
    if (now.version !== expectedVersion) throw refuse(409, 'VERSION_CONFLICT');
    const message = s.auto_reply.message.trim();
    const problems: { path: string; message: string }[] = [];
    if (!message) problems.push({ path: '/auto_reply/message', message: 'Required' });
    if (message.length > 500) problems.push({ path: '/auto_reply/message', message: 'Too big: expected string to have <=500 characters' });
    s.auto_reply.hours.days.forEach((d, i) => {
      if (!isTime(d.open)) problems.push({ path: '/auto_reply/hours/days/' + i + '/open', message: 'Use a time such as 08:00' });
      if (!isTime(d.close) || d.close <= d.open)
        problems.push({ path: '/auto_reply/hours/days/' + i + '/close', message: 'Use a time after the opening time' });
    });
    if (problems.length) throw refuse(400, 'VALIDATION_FAILED', problems);
    const next: ChatSettings = {
      office: s.office,
      auto_reply: { enabled: s.auto_reply.enabled, message, hours: structuredClone(s.auto_reply.hours), sample: false },
      version: now.version + 1,
    };
    this.saved.update((v) => ({ ...v, settings: { ...v.settings, [s.office]: next } }));
    save(KEY, this.saved());
    return structuredClone(next);
  }

  private check(title: string, body: string) {
    const problems: { path: string; message: string }[] = [];
    if (!title.trim()) problems.push({ path: '/title', message: 'Required' });
    if (title.trim().length > TITLE_MAX)
      problems.push({ path: '/title', message: 'Too big: expected string to have <=' + TITLE_MAX + ' characters' });
    if (!body.trim()) problems.push({ path: '/body', message: 'Required' });
    if (body.trim().length > BODY_MAX)
      problems.push({ path: '/body', message: 'Too big: expected string to have <=' + BODY_MAX + ' characters' });
    if (problems.length) throw refuse(400, 'VALIDATION_FAILED', problems);
  }

  private reply(id: string): [string, QuickReply[], QuickReply] {
    for (const [office, list] of Object.entries(this.saved().replies)) {
      const r = list.find((x) => x.id === id);
      if (r) return [office, list, r];
    }
    throw refuse(404, 'NOT_FOUND');
  }

  private setReplies(office: string, list: QuickReply[]) {
    this.saved.update((v) => ({ ...v, replies: { ...v.replies, [office]: list } }));
    save(KEY, this.saved());
  }

  private put(t: Thread) {
    this.saved.update((v) => ({ ...v, threads: { ...v.threads, [t.kind + '/' + t.ref]: t } }));
    save(KEY, this.saved());
  }
}
