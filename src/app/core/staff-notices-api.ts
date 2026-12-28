import { Injectable, inject, signal } from '@angular/core';
import { API_SAKUNA_SUBS, AccessService, Person, apiHidden, apiHiddenPage, canOpenSub } from './access';
import { ApiClient, ApiError, describeError } from './api-client';
import { canReadDisasters } from './disasters-api';
import { canImportResidents, canImportSakuna, canImportTulong } from './imports-api';
import { tabByKey } from './nav';
import { load, save } from './persist';
import { exportFileName } from './file-names';
import { textHas } from './text-match';

/**
 * System notices for staff (owner, 27 Nov 2026; contract "Staff notices"): what happened to my imports, exports,
 * advisories, access and Sakuna reports, and announcements from the Super Admin. Each notice belongs to one staff
 * person; the server returns only the caller's own. Shown in the bell's System view and on My work queue › System
 * notices. Local mode (sample data) keeps a few sample notices in this browser instead.
 */
export type NoticeCategory = 'imports' | 'exports' | 'advisories' | 'access' | 'sakuna' | 'requests' | 'system';
export type NoticeLevel = 'info' | 'success' | 'warning';

export interface StaffNotice {
  id: string;
  category: NoticeCategory;
  level: NoticeLevel;
  title: string;
  detail: string;
  /** An in-portal path ("/residents/imports/IMP-…"), never a URL; shown only if the person can open it. */
  link: string | null;
  link_label: string | null;
  created_at: string;
  read_at: string | null;
}
export type NoticeCounts = Record<NoticeCategory, number>;
export interface NoticeList {
  items: StaffNotice[];
  next_cursor: string | null;
  /** Unread notices in all categories. */
  unread: number;
  /** Unread notices per category, whatever the filters. */
  counts: NoticeCounts;
}
export interface NoticeQuery {
  category?: NoticeCategory;
  unread?: boolean;
  q?: string;
  since?: string;
  limit?: number;
  cursor?: string;
}
export interface NewNotice {
  title: string;
  detail?: string;
  link?: string;
  link_label?: string;
  /** The same id again (a retry) sends nothing twice. */
  client_uuid?: string;
}

export const NOTICE_CATEGORIES: readonly NoticeCategory[] = ['imports', 'exports', 'advisories', 'access', 'sakuna', 'requests', 'system'];
/** The categories as the dropdowns offer them (owner's boards): imports and exports are one choice. */
export const NOTICE_GROUPS: readonly { key: string; label: string; cats: readonly NoticeCategory[] }[] = [
  { key: 'files', label: 'Imports and exports', cats: ['imports', 'exports'] },
  { key: 'advisories', label: 'Advisories and broadcasts', cats: ['advisories'] },
  { key: 'access', label: 'Access and accounts', cats: ['access'] },
  { key: 'sakuna', label: 'Sakuna reports', cats: ['sakuna'] },
  { key: 'requests', label: 'Requests and applications', cats: ['requests'] },
  { key: 'system', label: 'System updates', cats: ['system'] },
];
export const CATEGORY_LABEL: Record<NoticeCategory, string> = {
  imports: 'Imports',
  exports: 'Exports',
  advisories: 'Advisories',
  access: 'Access',
  sakuna: 'Sakuna reports',
  requests: 'Requests',
  system: 'System updates',
};
export const CATEGORY_ICON: Record<NoticeCategory, string> = {
  imports: 'upload',
  exports: 'download',
  advisories: 'megaphone',
  access: 'key',
  sakuna: 'alert',
  requests: 'doc',
  system: 'info',
};
const NO_COUNTS: NoticeCounts = { imports: 0, exports: 0, advisories: 0, access: 0, sakuna: 0, requests: 0, system: 0 };

/** What the System parts say when the server has no notices feed yet. */
export const MISSING_FEED = 'System notices need the latest server.';
/** An older backend answers 404 NOT_FOUND for `/staff/notices`. */
export const isMissingFeed = (e: unknown) => e instanceof ApiError && e.status === 404 && e.code === 'NOT_FOUND';

const IMPORTS: Record<string, (p: Person) => boolean> = {
  residents: canImportResidents,
  tulong: canImportTulong,
  sakuna: canImportSakuna,
};
/**
 * Whether a notice's link may be shown to this person: an in-portal path (never a URL, no `..`), to a sub function they
 * can open in this build. Anything else is not shown, so a notice never leads to "No access" or "Not found".
 */
export function noticeLinkOpens(p: Person, link: string | null | undefined, mode: 'api' | 'local'): boolean {
  if (!link || !/^\/[A-Za-z0-9][A-Za-z0-9/_.~%-]*(\?[A-Za-z0-9=&_.~%-]*)?$/.test(link) || link.includes('//')) return false;
  const path = link.split('?')[0];
  const parts = path.slice(1).split('/');
  if (parts.some((s) => s === '.' || s === '..')) return false;
  const [tab, sub, ...rest] = parts;
  // Imports pages are API builds only, for people who may import in that area.
  if (sub === 'imports' && IMPORTS[tab]) return mode === 'api' && IMPORTS[tab](p);
  // A disaster's own page (API builds) opens for anyone who can open one of the Sakuna pages that list disasters.
  if (tab === 'sakuna' && sub === 'disasters') return mode === 'api' && canReadDisasters(p);
  const known = tabByKey(tab)?.subs.some((s) => s.slug === sub) || (mode === 'api' && tab === 'sakuna' && API_SAKUNA_SUBS.includes(sub));
  if (!sub || !known) return false;
  if (mode === 'api' && (apiHidden(tab, sub) || (!rest.length && apiHiddenPage(tab, sub)))) return false;
  return canOpenSub(p, tab, sub);
}

/**
 * Local mode's sample notices, the same for each sample person (their read marks are their own). Times are relative to
 * now so the Today and Earlier groups always have something. Sample wording; nothing here happened.
 */
function sampleNotices(now: number): Omit<StaffNotice, 'read_at'>[] {
  // Today's two notices (5 and 190 minutes ago) stay on today's Manila date at any hour: early in the Manila day they are
  // drawn closer together, in the same order, as the sample chats do (core/chat-sample.ts).
  const local = new Date(now + 8 * 3_600_000);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), -8, 0);
  const todayScale = Math.min(1, Math.max(0, now - midnight) / (190 * 60_000));
  const at = (min: number) => new Date(now - (min <= 190 ? Math.round(min * 60_000 * todayScale) : min * 60_000)).toISOString();
  return [
    {
      id: 'sample-notice-1',
      category: 'imports',
      level: 'warning',
      title: 'Sample import of residents finished',
      detail: '118 rows saved · 2 need fixing',
      link: '/residents/resident-registry',
      link_label: 'Open the registry',
      created_at: at(5),
    },
    {
      id: 'sample-notice-2',
      category: 'advisories',
      level: 'warning',
      title: 'Sample advisory: 12 messages could not be delivered',
      detail: 'Sent to 1,240 residents',
      link: '/notifications/delivery-log',
      link_label: 'Open the delivery log',
      created_at: at(190),
    },
    {
      id: 'sample-notice-3',
      category: 'sakuna',
      level: 'info',
      title: 'Disaster started: Sample Typhoon',
      detail: 'Recorded by MDRRMO Staff 1',
      link: '/sakuna/reports-and-executive',
      link_label: 'Open Reports',
      created_at: at(60 * 26),
    },
    {
      id: 'sample-notice-4',
      category: 'access',
      level: 'info',
      title: 'Your access changed (sample)',
      detail: 'Tulong › Applications now includes Approve · by Super Admin',
      link: null,
      link_label: null,
      created_at: at(60 * 28),
    },
    {
      id: 'sample-notice-5',
      category: 'exports',
      level: 'success',
      title: 'Sample resident registry export is ready',
      detail: exportFileName('resident-registry', 'csv', { date: at(60 * 30) }),
      link: '/dashboard/reports-and-exports',
      link_label: 'Open Reports & exports',
      created_at: at(60 * 30),
    },
    {
      id: 'sample-notice-6',
      category: 'system',
      level: 'info',
      title: 'Sample planned maintenance',
      detail: 'The portal may be slow for an hour on Sunday night.',
      link: null,
      link_label: null,
      created_at: at(60 * 50),
    },
  ];
}
/** Read on arrival in local mode, so the list shows both kinds. */
const SAMPLE_READ = ['sample-notice-3', 'sample-notice-5', 'sample-notice-6'];

@Injectable({ providedIn: 'root' })
export class StaffNoticesApi {
  private readonly api = inject(ApiClient);
  private readonly access = inject(AccessService);
  /** Unread notices, from the latest reply: in all and per category. Null before the first. */
  readonly summary = signal<{ unread: number; counts: NoticeCounts } | null>(null);
  /** The server has no notices feed (an older backend). */
  readonly missing = signal(false);
  /** Goes up after anything marked read or posted, so open views read again. */
  readonly changed = signal(0);

  /** Local mode: sample notices kept in this browser. */
  get sample(): boolean {
    return this.access.mode !== 'api';
  }

  async list(q: NoticeQuery, signal?: AbortSignal): Promise<NoticeList> {
    if (this.sample) return this.listNow(q);
    try {
      const r = await this.api.get<NoticeList>('/staff/notices', {
        query: {
          category: q.category,
          unread: q.unread ? true : undefined,
          q: q.q?.trim() || undefined,
          since: q.since,
          limit: q.limit,
          cursor: q.cursor,
        },
        signal,
      });
      this.missing.set(false);
      this.summary.set({ unread: r.unread, counts: { ...NO_COUNTS, ...r.counts } });
      return r;
    } catch (e) {
      if (isMissingFeed(e)) {
        this.missing.set(true);
        this.summary.set(null);
      }
      throw e;
    }
  }

  /** Local mode, answered at once (the cursor is an offset). */
  listNow(q: NoticeQuery): NoticeList {
    const all = this.sampleAll();
    const since = q.since ? Date.parse(q.since) : NaN;
    const rows = all.filter(
      (n) =>
        (!q.category || n.category === q.category) &&
        (!q.unread || !n.read_at) &&
        textHas(n.title + ' ' + n.detail, q.q ?? '') &&
        (Number.isNaN(since) || Date.parse(n.created_at) >= since),
    );
    const from = Number(q.cursor ?? 0) || 0,
      limit = q.limit ?? 30;
    const counts = { ...NO_COUNTS };
    for (const n of all) if (!n.read_at) counts[n.category]++;
    const unread = Object.values(counts).reduce((a, b) => a + b, 0);
    this.summary.set({ unread, counts });
    this.missing.set(false);
    return { items: rows.slice(from, from + limit), next_cursor: from + limit < rows.length ? String(from + limit) : null, unread, counts };
  }

  /** Marks one notice read (idempotent) and returns it as it is now. */
  async markRead(n: StaffNotice): Promise<StaffNotice> {
    if (n.read_at) return n;
    let out: StaffNotice;
    if (this.sample) {
      this.saveRead([...this.readIds(), n.id]);
      out = { ...n, read_at: new Date().toISOString() };
    } else {
      out = (await this.api.post<{ notice: StaffNotice }>('/staff/notices/' + encodeURIComponent(n.id) + '/read')).notice;
    }
    this.summary.update((s) => {
      if (!s || !s.counts[n.category]) return s;
      return { unread: Math.max(0, s.unread - 1), counts: { ...s.counts, [n.category]: s.counts[n.category] - 1 } };
    });
    this.changed.update((v) => v + 1);
    return out;
  }

  /** Marks every notice read (or one category's) and returns how many changed. */
  async markAllRead(category?: NoticeCategory): Promise<number> {
    let updated: number;
    if (this.sample) {
      const unread = this.sampleAll().filter((n) => !n.read_at && (!category || n.category === category));
      this.saveRead([...this.readIds(), ...unread.map((n) => n.id)]);
      updated = unread.length;
    } else {
      updated = (await this.api.post<{ updated: number }>('/staff/notices/read-all', category ? { category } : {})).updated;
    }
    this.summary.update((s) => {
      if (!s) return s;
      if (!category) return { unread: 0, counts: { ...NO_COUNTS } };
      return { unread: Math.max(0, s.unread - s.counts[category]), counts: { ...s.counts, [category]: 0 } };
    });
    this.changed.update((v) => v + 1);
    return updated;
  }

  /** Super Admin: one System updates notice to every active staff person. Returns how many were sent. */
  async announce(body: NewNotice): Promise<number> {
    let sent: number;
    if (this.sample) {
      const posted = load<StaffNotice[]>('staff-notices.posted', []);
      const n: StaffNotice = {
        id: 'sample-posted-' + (posted.length + 1),
        category: 'system',
        level: 'info',
        title: body.title,
        detail: body.detail ?? '',
        link: body.link ?? null,
        link_label: body.link ? body.link_label || 'Open' : null,
        created_at: new Date().toISOString(),
        read_at: null,
      };
      save('staff-notices.posted', [n, ...posted]);
      sent = this.access.all().length;
    } else {
      sent = (await this.api.post<{ sent: number }>('/staff/notices/announce', body)).sent;
    }
    this.changed.update((v) => v + 1);
    return sent;
  }

  private readKey() {
    return 'staff-notices.read.' + this.access.current().id;
  }
  private readIds(): string[] {
    return load<string[] | null>(this.readKey(), null) ?? SAMPLE_READ;
  }
  private saveRead(ids: string[]) {
    save(this.readKey(), [...new Set(ids)]);
  }
  private sampleAll(now = Date.now()): StaffNotice[] {
    const read = new Set(this.readIds());
    const posted = load<StaffNotice[]>('staff-notices.posted', []);
    return [...posted, ...sampleNotices(now).map((n): StaffNotice => ({ ...n, read_at: null }))]
      .map((n) => ({ ...n, read_at: read.has(n.id) ? (n.read_at ?? n.created_at) : null }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}

/** What a list of notices is narrowed to. `cats` null: every category. */
export interface NoticeFilter {
  cats: readonly NoticeCategory[] | null;
  unread: boolean;
  q: string;
  since: string | null;
}

/**
 * A list of notices, newest first, with "Load more". A choice of two categories (Imports and exports) reads both
 * from the server and merges them: a notice is shown only once nothing newer can still come from the other.
 */
export class NoticeFeed {
  readonly items = signal<StaffNotice[]>([]);
  readonly more = signal(false);
  readonly loading = signal(false);
  readonly loaded = signal(false);
  /** A failure other than the missing feed (that one is `missing` on the service). */
  readonly error = signal('');
  private streams: { cat?: NoticeCategory; cursor: string | null; done: boolean; got: StaffNotice[] }[] = [];
  private filter: NoticeFilter = { cats: null, unread: false, q: '', since: null };
  private epoch = 0;
  private abort: AbortController | null = null;

  constructor(
    private readonly svc: StaffNoticesApi,
    private readonly limit: number,
  ) {}

  /**
   * Reads the first page for these filters. Local mode answers before this returns. `quiet` keeps the list on screen
   * until the reply replaces it (a timed re-read with the same filters).
   */
  reset(f: NoticeFilter, quiet = false): Promise<void> {
    this.filter = f;
    this.epoch++;
    this.abort?.abort();
    this.streams = (f.cats ?? [undefined]).map((cat) => ({ cat, cursor: null, done: false, got: [] }));
    if (!quiet) {
      this.items.set([]);
      this.more.set(false);
      this.error.set('');
    }
    return this.fetch(this.streams);
  }
  loadMore(): Promise<void> {
    return this.fetch(this.streams.filter((s) => !s.done));
  }
  /** Puts a notice back as the server now has it (after marking it read). */
  patch(n: StaffNotice) {
    for (const s of this.streams) s.got = s.got.map((x) => (x.id === n.id ? n : x));
    this.items.update((list) => list.map((x) => (x.id === n.id ? n : x)));
  }
  /** Every notice shown is read now. */
  allRead() {
    const at = new Date().toISOString();
    for (const s of this.streams) s.got = s.got.map((x) => (x.read_at ? x : { ...x, read_at: at }));
    this.items.update((list) => list.map((x) => (x.read_at ? x : { ...x, read_at: at })));
  }
  stop() {
    this.epoch++;
    this.abort?.abort();
  }

  private query(s: { cat?: NoticeCategory; cursor: string | null }): NoticeQuery {
    return {
      category: s.cat,
      unread: this.filter.unread || undefined,
      q: this.filter.q || undefined,
      since: this.filter.since ?? undefined,
      limit: this.limit,
      cursor: s.cursor ?? undefined,
    };
  }

  private fetch(streams: typeof this.streams): Promise<void> {
    if (!streams.length) return Promise.resolve();
    const epoch = this.epoch;
    if (this.svc.sample) {
      streams.forEach((s) => this.take(s, this.svc.listNow(this.query(s))));
      this.publish();
      this.loaded.set(true);
      return Promise.resolve();
    }
    const abort = (this.abort = new AbortController());
    this.loading.set(true);
    return Promise.all(streams.map((s) => this.svc.list(this.query(s), abort.signal)))
      .then((replies) => {
        if (epoch !== this.epoch) return;
        replies.forEach((r, i) => this.take(streams[i], r));
        this.publish();
        this.error.set('');
      })
      .catch((e) => {
        if (epoch !== this.epoch || abort.signal.aborted) return;
        this.error.set(isMissingFeed(e) ? '' : describeError(e));
      })
      .finally(() => {
        if (epoch !== this.epoch) return;
        this.loading.set(false);
        this.loaded.set(true);
      });
  }
  private take(s: (typeof this.streams)[number], r: NoticeList) {
    s.got.push(...r.items);
    s.cursor = r.next_cursor;
    s.done = !r.next_cursor;
  }
  private publish() {
    const seen = new Set<string>();
    const all = this.streams
      .flatMap((s) => s.got)
      .filter((n) => !seen.has(n.id) && !!seen.add(n.id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    // The oldest notice read so far from each list that has more: nothing older is shown until that list is read on.
    const horizon = this.streams
      .filter((s) => !s.done && s.got.length)
      .map((s) => s.got[s.got.length - 1].created_at)
      .reduce((a, b) => (a > b ? a : b), '');
    this.items.set(horizon ? all.filter((n) => n.created_at >= horizon) : all);
    this.more.set(this.streams.some((s) => !s.done));
  }
}
