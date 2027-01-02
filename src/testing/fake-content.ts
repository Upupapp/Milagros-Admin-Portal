import { can, StaffMe } from '../app/core/access';
import type { ContentItem } from '../app/core/content-api';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { STAFF_ME } from './staff-me.fixtures';

const T0 = '2026-09-20T01:00:00.000Z';

/** Starting rows per collection, shaped like backend 1.1.1 replies. */
export const CONTENT = (): Record<string, ContentItem[]> => ({
  posts: [
    {
      id: 'p1',
      kind: 'Abiso',
      title: 'Coastal cleanup this Saturday',
      body: 'Bring gloves.',
      official: 'LGU',
      author: 'LGU',
      barangay: null,
      category: 'environment',
      media: [],
      status: 'Published',
      published_at: T0,
      published_by: 'Seed',
      updated_at: T0,
      version: 1,
    },
    {
      id: 'p2',
      kind: 'Programa',
      title: 'Free rabies shots',
      body: 'At the plaza.',
      official: '',
      author: '',
      barangay: null,
      category: 'health',
      media: [],
      status: 'Draft',
      published_at: null,
      updated_at: T0,
      version: 1,
    },
  ],
  events: [
    {
      id: 'e1',
      title: 'Eye screening',
      starts_on: '2026-10-07',
      ends_on: null,
      time_label: '8:00 AM',
      venue: 'Covered court',
      category: 'health',
      is_free: true,
      summary: null,
      status: 'Published',
      published_at: T0,
      updated_at: T0,
      version: 1,
      interested: 3,
    },
  ],
  banners: [
    {
      id: 'b1',
      kind: 'banner',
      key: '1',
      live: { alt: 'The MILAGROS letters', caption: 'Landmark', photo_file_id: null, link: null },
      draft: null,
      status: 'Live',
      sort: 0,
      has_unpublished: false,
      version: 1,
    },
    {
      id: 'b2',
      kind: 'banner',
      key: '2',
      live: { alt: 'Park Naton', caption: '', photo_file_id: 'f-live', link: null },
      draft: { alt: 'Park Naton at dusk', caption: '', photo_file_id: 'f-new', link: null },
      status: 'Live',
      sort: 1,
      has_unpublished: true,
      version: 2,
    },
  ],
  incidents: [
    {
      id: 'i1',
      ref: 'INC-2026-0001',
      type: 'flood',
      title: 'Flooding',
      severity: 'High',
      barangay: 'Tawad',
      sitio: 'Proper',
      description: 'Water up to the knees.',
      status: 'New',
      reporter_name: 'Lorna Dizon',
      history: [{ what: 'Reported', by: 'Lorna Dizon', at: T0 }],
      created_at: T0,
      version: 1,
    },
    {
      id: 'i2',
      ref: 'INC-2026-0002',
      type: 'fire',
      title: 'Fire',
      severity: 'High',
      barangay: 'Bacolod',
      sitio: '',
      description: 'Grass fire.',
      status: 'New',
      reporter_name: 'Teodoro Manalo',
      history: [],
      created_at: T0,
      version: 1,
    },
  ],
  advisories: [
    {
      id: 'a1',
      title: 'Gale warning',
      body: 'Small boats stay ashore.',
      level: 'warning',
      audience_barangays: [],
      expires_at: null,
      status: 'Draft',
      updated_at: T0,
      version: 1,
    },
  ],
  hotlines: [
    {
      id: 'h1',
      name: 'Emergency',
      office: 'National',
      number: '911',
      kind: 'emergency',
      source: 'EO 56',
      shown: true,
      sort: 0,
      updated_at: T0,
      version: 1,
    },
  ],
  ids: [
    {
      id: 'r1',
      number: 'MM-RES-2024-9101',
      holder_name: 'Rosario Villanueva',
      barangay: 'Tawad',
      status: 'Active',
      issued_at: T0,
      valid_until: '2029-10-04',
      generation: 1,
      suspended_reason: null,
      history: [{ what: 'Issued', by: 'System', at: T0 }],
      version: 1,
    },
  ],
});

const PATHS: Record<string, { col: string; tab: string; item: string; write: string; publish: string; scoped?: boolean }> = {
  '/staff/posts': { col: 'posts', tab: 'balita', item: 'Balita posts', write: 'Write', publish: 'Publish' },
  '/staff/events': { col: 'events', tab: 'balita', item: 'Events', write: 'Write', publish: 'Publish' },
  '/staff/banners': { col: 'banners', tab: 'app-content', item: 'Home banners', write: 'Edit', publish: 'Publish' },
  '/staff/incidents': { col: 'incidents', tab: 'sakuna', item: 'Incident reports', write: 'Respond', publish: 'Respond', scoped: true },
  '/staff/advisories': { col: 'advisories', tab: 'sakuna', item: 'Advisories & alerts', write: 'Publish', publish: 'Publish' },
  '/staff/hotlines': { col: 'hotlines', tab: 'sakuna', item: 'Hotlines', write: 'Publish', publish: 'Publish' },
  '/staff/resident-ids': { col: 'ids', tab: 'digital-id', item: 'Milagros Resident ID', write: 'Issue', publish: 'Suspend', scoped: true },
};

/**
 * Adds the A4 content routes to a {@link fakeBackend}: lists (status, q, barangay; scoped collections limited to the
 * caller's barangays; `limit`/`cursor` paging), single GETs, create, patch, delete and the verbs. Like backend 1.1.3,
 * writes check `expected_version` (body or query; 409 VERSION_CONFLICT), incident moves check `version` (409 STALE),
 * and app content replies carry `photo { live, draft }`. `touch` changes a row as someone else would. Specs only.
 */
export function fakeContent(api: ReturnType<typeof fakeBackend>) {
  const db = CONTENT();
  let n = 10;
  const who = (c: Call) => /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
  const meOf = (c: Call) => {
    const id = who(c);
    return id ? (STAFF_ME[id as keyof typeof STAFF_ME] as StaffMe | undefined) : undefined;
  };
  const inScope = (me: StaffMe, b: unknown) =>
    me.person.superAdmin || me.person.scope === 'lgu' || (Array.isArray(me.person.scope) && me.person.scope.includes(String(b)));
  const bump = (x: ContentItem) => {
    if (typeof x.version === 'number') x.version += 1;
    x.updated_at = new Date(Date.parse(String(x.updated_at ?? T0)) + 60_000).toISOString();
  };

  const files: { id: string; purpose: string }[] = [];
  /** Spec switches: `rejectRatio` makes POST /files answer 422 IMAGE_ASPECT_RATIO; audience-count queries are kept. */
  const state = { rejectRatio: false, audienceQueries: [] as string[] };
  /** Signed links handed out from now on expire at this time (specs set it in the past to test the refetch). */
  let signedUntil = '2099-01-01T00:00:00.000Z';
  /** The reply shape: app content gains `photo { live, draft }` (public path for a Live item's live picture). */
  const view = (x: ContentItem): ContentItem => {
    const out = structuredClone(x);
    if (!('live' in x)) return out;
    const id = (c: unknown) =>
      c && typeof c === 'object' && typeof (c as Record<string, unknown>)['photo_file_id'] === 'string'
        ? ((c as Record<string, unknown>)['photo_file_id'] as string)
        : null;
    const live = id(x['live']);
    const draft = id(x['draft']);
    const signed = (f: string) => ({ file_id: f, url: 'http://files.test/signed/' + f, expires_at: signedUntil });
    out['photo'] = {
      live: live ? (x.status === 'Live' ? { file_id: live, url: '/api/v1/public-files/' + live, expires_at: null } : signed(live)) : null,
      draft: draft ? signed(draft) : null,
    };
    return out;
  };
  api.on((c) => {
    // Pictures: uploads and signed URLs (app content).
    if (c.method === 'POST' && c.path === '/files') {
      if (state.rejectRatio)
        return envelope(422, 'IMAGE_ASPECT_RATIO', 'The picture must be 16:9', {
          details: {
            purpose: 'banner',
            expected: '16:9',
            expected_ratio: 1.7778,
            actual_ratio: 1.3333,
            width: 1200,
            height: 900,
            tolerance: 0.03,
          },
        });
      const f = { id: 'f-up-' + n++, purpose: String((c.body as FormData).get('purpose')) };
      files.push(f);
      return { status: 201, body: { id: f.id, purpose: f.purpose, mime: 'image/jpeg', size: 1000, width: 1200, height: 900 } };
    }
    let fm: RegExpExecArray | null;
    if (c.method === 'GET' && (fm = /^\/files\/([^/]+)\/url$/.exec(c.path)))
      return {
        status: 200,
        body: { url: 'http://files.test/' + fm[1], path: '/api/v1/files/' + fm[1] + '/raw?sig=x', expires_at: '2099-01-01T00:00:00.000Z' },
      };
    // v1.1.4: who an advisory would reach (same audience rules as publish).
    if (c.method === 'GET' && c.path === '/staff/advisories/audience-count') {
      state.audienceQueries.push(c.search ?? '');
      return {
        status: 200,
        body: {
          level: 'warning',
          emergency: false,
          audience_barangays: [],
          audience: 'All barangays',
          residents: 1234,
          inbox: 1234,
          push_recipients: 1100,
          devices: 1300,
          muted: 134,
          template_paused: false,
        },
      };
    }
    // QA8-01: the category list is open to Categories & tags View and to Balita posts writers (they pick one).
    if (
      c.method === 'GET' &&
      c.path === '/staff/categories' &&
      meOf(c) &&
      !can(meOf(c)!.person, 'balita', 'Categories & tags', 'View') &&
      !can(meOf(c)!.person, 'balita', 'Balita posts', 'Write')
    )
      return envelope(403, 'NO_ACCESS', 'No access to Categories & tags');
    if (c.method === 'GET' && c.path === '/staff/categories')
      return {
        status: 200,
        body: {
          items: [
            { id: 'c1', key: 'health', name: 'Health', status: 'Active' },
            { id: 'c2', key: 'notice', name: 'Notice', status: 'Active' },
            { id: 'c3', key: 'old', name: 'Old', status: 'Hidden' },
          ],
        },
      };
    const base = Object.keys(PATHS).find((p) => c.path === p || c.path.startsWith(p + '/'));
    if (!base) return undefined;
    const me = meOf(c);
    if (!me) return undefined;
    const spec = PATHS[base];
    const p = me.person;
    if (!can(p, spec.tab, spec.item, 'View')) return envelope(403, 'MISSING_ACTION', 'Needs View on ' + spec.item);
    const rows = db[spec.col];
    const need = (a: string) => (can(p, spec.tab, spec.item, a) ? null : envelope(403, 'MISSING_ACTION', `Needs ${a} on ${spec.item}`));
    const rest = c.path.slice(base.length).split('/').filter(Boolean);
    const b = { ...((c.body ?? {}) as Record<string, unknown>) }; // a copy: the recorded call keeps what was sent
    if (!rest.length && c.method === 'GET') {
      const q = new URLSearchParams(c.search);
      const st = q.get('status');
      const text = (q.get('q') ?? '').toLowerCase();
      const brgy = q.get('barangay');
      const items = rows.filter(
        (x) =>
          (!spec.scoped || inScope(me, x['barangay'])) &&
          (!st || x.status === st) &&
          (!brgy || x['barangay'] === brgy) &&
          (!text || JSON.stringify(x).toLowerCase().includes(text)),
      );
      const from = Number(q.get('cursor') ?? 0);
      const limit = q.get('limit') ? Number(q.get('limit')) : items.length;
      return {
        status: 200,
        body: { items: items.slice(from, from + limit).map(view), next_cursor: items.length > from + limit ? String(from + limit) : null },
      };
    }
    if (!rest.length && c.method === 'POST') {
      const no = need(spec.write);
      if (no) return no;
      if (typeof b['title'] === 'string' && b['title'].length < 3)
        return envelope(400, 'VALIDATION_FAILED', 'Check the fields', { details: { fields: { title: 'Too short' } } });
      const x: ContentItem =
        spec.col === 'banners'
          ? {
              id: 'new-' + n++,
              kind: 'banner',
              key: String(rows.length + 1),
              live: null,
              draft: b,
              status: 'Draft',
              sort: b['sort'] ?? rows.length,
              has_unpublished: true,
              version: 1,
            }
          : { ...b, id: 'new-' + n++, status: 'Draft', updated_at: T0, version: 1 };
      rows.push(x);
      return { status: 201, body: x };
    }
    const x = rows.find((r) => r.id === rest[0] && (!spec.scoped || inScope(me, r['barangay'])));
    if (!x) return envelope(404, 'NOT_FOUND');
    const verb = rest[1];
    if (!verb && c.method === 'GET') return { status: 200, body: view(x) };
    // v1.1.3: expected_version in the body, or in the query for bodiless verbs and DELETE.
    const evq = new URLSearchParams(c.search).get('expected_version');
    const ev = b['expected_version'] ?? (evq === null ? undefined : Number(evq));
    delete b['expected_version'];
    if (ev !== undefined && ev !== x.version) return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this; reload it');
    if (!verb && c.method === 'DELETE') {
      const no = need(spec.col === 'banners' ? spec.publish : spec.write); // as the server: app content is deleted with Publish
      if (no) return no;
      rows.splice(rows.indexOf(x), 1);
      return { status: 204, body: undefined };
    }
    if (!verb && c.method === 'PATCH') {
      const no = need(spec.write);
      if (no) return no;
      if (spec.col === 'banners') {
        x['draft'] = { ...((x['draft'] ?? x['live']) as object), ...b };
        x['has_unpublished'] = true;
      } else Object.assign(x, b);
      bump(x);
      return { status: 200, body: view(x) };
    }
    if (c.method === 'POST' && verb) {
      if (spec.col === 'incidents') {
        const no = need('Respond');
        if (no) return no;
        if (b['version'] !== undefined && b['version'] !== x.version) return envelope(409, 'STALE', 'Someone else changed this report');
        x.status = String(b['to']);
        (x['history'] as unknown[]).push({ what: String(b['to']) + (b['remarks'] ? ': ' + b['remarks'] : ''), by: p.name, at: T0 });
      } else if (spec.col === 'ids') {
        const no = need(verb === 'reissue' ? 'Issue' : 'Suspend'); // as the server: Suspend also puts an ID back
        if (no) return no;
        if (verb === 'suspend')
          Object.assign(x, { status: 'Suspended', suspended_reason: b['reason'], suspended_at: T0, suspended_by: p.name });
        if (verb === 'reinstate') Object.assign(x, { status: 'Active', suspended_reason: null });
        if (verb === 'reissue') Object.assign(x, { generation: Number(x['generation']) + 1 });
      } else {
        const no = need(verb === 'discard' ? spec.write : spec.publish);
        if (no) return no;
        if (verb === 'publish') {
          if (spec.col === 'banners')
            Object.assign(x, { live: x['draft'] ?? x['live'], draft: null, status: 'Live', has_unpublished: false });
          else Object.assign(x, { status: 'Published', published_at: T0, published_by: p.name });
        }
        if (verb === 'archive') x.status = 'Archived';
        if (verb === 'hide') x.status = 'Hidden';
        if (verb === 'discard') Object.assign(x, { draft: null, has_unpublished: false });
      }
      bump(x);
      return { status: 200, body: view(x) };
    }
    return undefined;
  });

  return {
    db,
    files,
    state,
    /** Someone else edits a row (bumps its version / update time). */
    expireLinks(at: string) {
      signedUntil = at;
    },
    touch(col: string, id: string, change: Record<string, unknown>) {
      const x = db[col].find((r) => r.id === id)!;
      Object.assign(x, change);
      bump(x);
    },
  };
}
