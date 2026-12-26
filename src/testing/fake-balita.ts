import { can, StaffMe } from '../app/core/access';
import type { ContentItem } from '../app/core/content-api';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { fakeContent } from './fake-content';
import { STAFF_ME } from './staff-me.fixtures';

export interface FakeComment {
  id: string;
  post_id: string;
  post_title: string;
  author: string;
  body: string;
  status: string;
  created_at: string;
  moderated_by: string | null;
  moderated_at: string | null;
  moderation_reason: string | null;
  version?: number;
  replies?: { id: string; body: string; by: string; at: string; edited_by: string | null; edited_at: string | null }[];
  by_lgu?: boolean;
}

/**
 * The Balita routes of API-BALITA.md v0.2 on top of {@link fakeContent}'s posts: the filtered, counted and paged
 * `GET /staff/posts`, the summary, paged comments, the audience count, scheduling and the export. Figures are counted
 * from the rows, with `history` standing in for the server's `then_30d` and `daily`. Specs only.
 */
export function fakeBalita(api: ReturnType<typeof fakeBackend>, fc: ReturnType<typeof fakeContent>, comments: FakeComment[] = []) {
  const posts = fc.db['posts'];
  const state = {
    comments,
    /** The figures 30 days ago (the change); the daily series is a straight line from there to now. */
    then: { published: 0, drafts: 0, events: 0, previous24h: 0 },
    audience: { registered: 10359, notify_on: 2140 } as { registered: number; notify_on: number } | null,
    testData: true,
    exports: [] as { at: string; by: string; format: string; period_days: number; from: string; to: string; prepared_for: string | null }[],
    /** A schedule refusal the next POST /schedule answers with (SCHEDULE_TOO_SOON …). */
    refuseSchedule: '' as string,
    failSummary: false,
  };
  const meOf = (c: Call) => {
    const id = /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
    return id ? (STAFF_ME[id as keyof typeof STAFF_ME] as StaffMe | undefined)?.person : undefined;
  };
  const scope = (q: URLSearchParams) => (p: ContentItem) => {
    const b = q.get('barangay'),
      k = q.get('kind'),
      cat = q.get('category');
    if (b === 'whole_lgu' ? !!p['barangay'] : b && p['barangay'] !== b) return false;
    if (k && p['kind'] !== k) return false;
    if (cat === 'none' ? !!p['category'] : cat && p['category'] !== cat) return false;
    return true;
  };
  const text = (q: URLSearchParams) => (p: ContentItem) => {
    const t = (q.get('q') ?? '').toLowerCase();
    return !t || (String(p['title']) + '\n' + String(p['body'])).toLowerCase().includes(t);
  };
  const visible = (postId: string) =>
    state.comments.filter((c) => c.post_id === postId && c.status === 'Visible').reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0);
  const shape = (p: ContentItem): ContentItem => ({
    comment_count: visible(p.id),
    like_count: 0,
    view_count: 0,
    share_count: 0,
    allow_comments: true,
    scheduled_at: null,
    scheduled_by: null,
    created_at: p['created_at'] ?? p.updated_at,
    ...structuredClone(p),
  });
  const page = <T>(rows: T[], q: URLSearchParams) => {
    const from = Number(q.get('cursor') ?? 0);
    const limit = q.get('limit') ? Number(q.get('limit')) : rows.length;
    return { items: rows.slice(from, from + limit), next_cursor: rows.length > from + limit ? String(from + limit) : null };
  };
  const line = (then: number, now: number) =>
    Array.from({ length: 30 }, (_, i) => ({ date: 'd' + i, value: Math.round(then + ((now - then) * i) / 29) }));
  const src = <T>(data: T) => ({ status: 'available', reasons: [], complete: true, checked_at: new Date().toISOString(), data });

  api.on((c) => {
    const me = meOf(c);
    if (!me) return undefined;
    const q = new URLSearchParams(c.search);
    const view = can(me, 'balita', 'Balita posts', 'View');
    if (c.method === 'GET' && c.path === '/staff/posts') {
      if (!view) return envelope(403, 'MISSING_ACTION');
      const scoped = posts.filter(scope(q)).filter(text(q));
      const st = q.get('status');
      const rows = scoped
        .filter((p) => !st || p.status === st)
        .sort(
          (a, b) =>
            String(b['created_at'] ?? b.updated_at).localeCompare(String(a['created_at'] ?? a.updated_at)) || b.id.localeCompare(a.id),
        )
        .map(shape);
      const n = (s: string) => scoped.filter((p) => p.status === s).length;
      return {
        status: 200,
        body: { ...page(rows, q), counts: { Draft: n('Draft'), Published: n('Published'), Archived: n('Archived') }, total: rows.length },
      };
    }
    if (c.method === 'GET' && c.path === '/staff/balita/summary') {
      if (!view) return envelope(403, 'MISSING_ACTION');
      if (state.failSummary) return envelope(500, 'INTERNAL', 'Boom');
      const s = posts.filter(scope(q));
      const pub = s.filter((p) => p.status === 'Published').length,
        dr = s.filter((p) => p.status === 'Draft');
      const ids = new Set(s.map((p) => p.id));
      const last = state.comments.filter(
        (x) => x.status === 'Visible' && ids.has(x.post_id) && Date.parse(x.created_at) >= Date.now() - 86400000,
      ).length;
      const events = fc.db['events'].filter(
        (e) => e.status === 'Published' && String(e['ends_on'] ?? e['starts_on']) >= new Date().toISOString().slice(0, 10),
      ).length;
      const byCat = new Map<string | null, number>();
      for (const p of posts
        .filter(
          scope(
            new URLSearchParams({
              ...(q.get('barangay') ? { barangay: q.get('barangay')! } : {}),
              ...(q.get('kind') ? { kind: q.get('kind')! } : {}),
            }),
          ),
        )
        .filter((p) => p.status === 'Published')) {
        const k = (p['category'] as string | null) || null;
        byCat.set(k, (byCat.get(k) ?? 0) + 1);
      }
      const names: Record<string, string> = { health: 'Health', notice: 'Notice', environment: 'Environment' };
      return {
        status: 200,
        body: {
          contract: 'balita-summary-v1',
          test_data: state.testData,
          published: src({ now: pub, then_30d: state.then.published, daily: line(state.then.published, pub) }),
          drafts: src({
            now: dr.length,
            then_30d: state.then.drafts,
            scheduled: dr.filter((p) => p['scheduled_at']).length,
            daily: line(state.then.drafts, dr.length),
          }),
          comments: src({ last_24h: last, previous_24h: state.then.previous24h, daily: line(0, last) }),
          upcoming_events: can(me, 'balita', 'Events', 'View')
            ? src({ now: events, then_30d: state.then.events, daily: line(state.then.events, events), kind_filter_applies: false })
            : { status: 'denied', reasons: ['MISSING_ACTION'], complete: false, checked_at: '', data: null },
          by_category: src(
            [...byCat.entries()].map(([key, count]) => ({ key, name: key ? (names[key] ?? key) : 'No category', hidden: false, count })),
          ),
        },
      };
    }
    if (c.method === 'GET' && c.path === '/staff/comments') {
      if (!view) return envelope(403, 'MISSING_ACTION');
      const st = q.get('status'),
        post = q.get('post_id');
      const rows = state.comments
        .filter((x) => (!st || x.status === st) && (!post || x.post_id === post))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { status: 200, body: { ...page(rows, q), total: rows.length } };
    }
    const mod = /^\/staff\/comments\/([^/]+)\/moderate$/.exec(c.path);
    if (c.method === 'POST' && mod) {
      const x = state.comments.find((k) => k.id === mod[1])!;
      const b = c.body as { action: string; reason?: string };
      Object.assign(
        x,
        b.action === 'hide'
          ? { status: 'Hidden', moderated_by: me.name, moderation_reason: b.reason ?? null }
          : { status: 'Visible', moderated_by: null, moderation_reason: null },
      );
      return { status: 200, body: x };
    }
    const say = /^\/staff\/posts\/([^/]+)\/comments$/.exec(c.path);
    if (c.method === 'POST' && say) {
      if (!can(me, 'balita', 'Balita posts', 'Publish')) return envelope(403, 'MISSING_ACTION');
      const x: FakeComment = {
        id: 'lgu' + (state.comments.length + 1),
        post_id: say[1]!,
        post_title: '',
        author: me.name,
        body: (c.body as { body: string }).body,
        status: 'Visible',
        created_at: new Date().toISOString(),
        moderated_by: null,
        moderated_at: null,
        moderation_reason: null,
        version: 1,
        replies: [],
        by_lgu: true,
      };
      state.comments.push(x);
      return { status: 201, body: structuredClone(x) };
    }
    const own = /^\/staff\/comments\/([^/]+)$/.exec(c.path);
    if (own && (c.method === 'PUT' || c.method === 'DELETE')) {
      const x = state.comments.find((k) => k.id === own[1])!;
      if (!x.by_lgu) return envelope(409, 'NOT_LGU_COMMENT');
      if (c.method === 'DELETE') {
        state.comments.splice(state.comments.indexOf(x), 1);
        return { status: 200, body: { deleted: true } };
      }
      Object.assign(x, { body: (c.body as { body: string }).body, version: (x.version ?? 0) + 1 });
      return { status: 200, body: structuredClone(x) };
    }
    if (c.method === 'GET' && c.path === '/staff/posts/audience') {
      if (!can(me, 'balita', 'Balita posts', 'Write')) return envelope(403, 'MISSING_ACTION');
      if (!state.audience) return envelope(500, 'INTERNAL');
      const b = q.get('barangay');
      return {
        status: 200,
        body: {
          barangay: b,
          scope: b ? 'barangay' : 'whole_lgu',
          registered: b ? 812 : state.audience.registered,
          notify_on: b ? 37 : state.audience.notify_on,
        },
      };
    }
    const sch = /^\/staff\/posts\/([^/]+)\/schedule$/.exec(c.path);
    if (sch && (c.method === 'POST' || c.method === 'DELETE')) {
      if (!can(me, 'balita', 'Balita posts', 'Publish')) return envelope(403, 'MISSING_ACTION');
      const x = posts.find((p) => p.id === sch[1]);
      if (!x) return envelope(404, 'NOT_FOUND');
      const ev = c.method === 'POST' ? (c.body as { expected_version?: number }).expected_version : Number(q.get('expected_version'));
      if (ev !== undefined && ev !== x.version) return envelope(409, 'VERSION_CONFLICT');
      if (c.method === 'POST') {
        if (state.refuseSchedule)
          return envelope(state.refuseSchedule === 'NOT_DRAFT' ? 409 : 400, state.refuseSchedule, 'Refused', { details: { field: 'at' } });
        if (x.status !== 'Draft') return envelope(409, 'NOT_DRAFT');
        Object.assign(x, { scheduled_at: new Date((c.body as { at: string }).at).toISOString(), scheduled_by: me.name });
      } else {
        if (!x['scheduled_at']) return envelope(409, 'NOT_SCHEDULED');
        Object.assign(x, { scheduled_at: null, scheduled_by: null });
      }
      x.version = (x.version ?? 0) + 1;
      return { status: 200, body: shape(x) };
    }
    // An edit by someone without Publish clears the schedule (API-BALITA.md §6).
    const edit = /^\/staff\/posts\/([^/]+)$/.exec(c.path);
    if (edit && c.method === 'PATCH' && !can(me, 'balita', 'Balita posts', 'Publish')) {
      const x = posts.find((p) => p.id === edit[1]);
      if (x) Object.assign(x, { scheduled_at: null, scheduled_by: null });
    }
    if (c.method === 'POST' && c.path === '/staff/balita/export') {
      if (!can(me, 'balita', 'Balita posts', 'Publish')) return envelope(403, 'MISSING_ACTION');
      const b = c.body as { format: string; period?: number; prepared_for?: string };
      state.exports.unshift({
        at: new Date().toISOString(),
        by: me.name,
        format: b.format,
        period_days: b.period ?? 30,
        from: '2026-10-13',
        to: '2026-11-11',
        prepared_for: b.prepared_for ?? null,
      });
      return {
        status: 200,
        body: 'file',
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition':
            'attachment; filename="milagros-balita-summary-2026-11-11.' + (b.format === 'xlsx' ? 'xlsx' : b.format) + '"',
        },
      };
    }
    if (c.method === 'GET' && c.path === '/staff/balita/exports') return { status: 200, body: { items: state.exports.slice(0, 3) } };
    return undefined;
  }, true);
  return state;
}
