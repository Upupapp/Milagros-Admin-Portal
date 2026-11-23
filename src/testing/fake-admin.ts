import { can, StaffMe } from '../app/core/access';
import type { ContentItem } from '../app/core/content-api';
import type { Call } from './fake-api';
import { envelope, fakeBackend } from './fake-api';
import { STAFF_ME } from './staff-me.fixtures';

const s = (v: unknown) => (typeof v === 'string' ? v : '');
const T0 = '2026-09-20T01:00:00.000Z';

/** Starting rows for the A5 lists, shaped like backend 1.1.5 replies (every editable row has a `version`; 0 = a retention rule never set). */
export const ADMIN = (): Record<string, ContentItem[]> => ({
  offices: [
    {
      id: 'o1',
      name: "Mayor's Office",
      subtitle: 'Executive',
      head_name: 'Hon. N. Magbalon',
      head_title: 'Municipal Mayor',
      location: 'Government Center',
      phone: '0917 000 0000',
      email: null,
      sort: 0,
      shown: true,
      updated_at: T0,
      version: 1,
    },
  ],
  faq: [
    {
      id: 'q1',
      section: 'Accounts',
      question: 'How do I verify my account?',
      answer: 'Visit your barangay hall with a valid ID.',
      status: 'Published',
      sort: 0,
      updated_at: T0,
      edited_by: 'Super Admin',
      version: 1,
    },
    {
      id: 'q2',
      section: 'Payments',
      question: 'Can I pay with GCash?',
      answer: 'Yes, through the app checkout.',
      status: 'Draft',
      sort: 1,
      updated_at: T0,
      edited_by: null,
      version: 1,
    },
  ],
  templates: [
    {
      key: 'request.released',
      name: 'Request released',
      when: 'A request is released',
      title: 'Ready: {title}',
      body: '{body}',
      status: 'Active',
      updated_at: T0,
      edited_by: null,
      version: 1,
    } as unknown as ContentItem,
  ], // keyed by `key`, no id
  retention: [
    {
      record: 'audit_log',
      label: 'Audit log',
      keep_days: 1825,
      action: 'archive',
      basis: 'NPC Circular 2023-06',
      status: 'Active',
      set_at: null,
      set_by: null,
      version: 0,
    } as unknown as ContentItem,
  ], // keyed by `record`; 0 = never set
  privacy: [
    {
      id: 'pr1',
      ref: 'PRV-2026-0001',
      type: 'access',
      type_label: 'Copy of my data',
      name: 'Rosario Villanueva',
      barangay: 'Tawad',
      details: 'Please send my data.',
      status: 'Pending Review',
      due_at: '2026-10-20T00:00:00.000Z',
      overdue: false,
      handled_by: null,
      history: [],
      updated_at: T0,
      version: 1,
    },
  ],
  roles: [
    {
      key: 'mswdo-staff',
      title: 'MSWDO staff',
      office: 'MSWDO',
      group: 'Social welfare',
      level: 'Staff',
      basis: 'RA 7160',
      listed: true,
      scope: 'barangay',
      note: null,
      grant: { tulong: { subs: ['applications'], items: {} } },
      holders: [{ name: 'MSWDO Staff 2' }],
      version: 1,
      built_in: true,
      customized_at: null,
    },
    {
      key: 'desk-clerk',
      title: 'Desk clerk',
      office: '',
      group: 'Custom',
      level: 'Staff',
      basis: 'Created in the Admin Portal',
      listed: true,
      scope: 'lgu',
      note: null,
      grant: {},
      holders: [],
      version: 1,
      built_in: false,
      customized_at: T0,
    },
  ] as unknown as ContentItem[],
  barangays: [{ id: 'bg1', name: 'Tawad', code: '054117026', population: 3121, status: 'Active' }],
});

const PATHS: Record<string, { col: string; tab: string; item: string; idKey?: string; one?: boolean; versioned?: boolean }> = {
  '/staff/directory/offices': { col: 'offices', tab: 'directory', item: 'Offices & heads', one: true, versioned: true },
  '/staff/faq': { col: 'faq', tab: 'support', item: 'Help & FAQ', versioned: true },
  '/staff/notification-templates': { col: 'templates', tab: 'notifications', item: 'Templates', idKey: 'key', versioned: true },
  '/staff/settings/retention': { col: 'retention', tab: 'settings', item: 'Data retention', idKey: 'record', versioned: true },
  '/staff/privacy-requests': { col: 'privacy', tab: 'support', item: 'Privacy requests', one: true, versioned: true },
  '/staff/roles': { col: 'roles', tab: 'access', item: 'Roles', idKey: 'key', versioned: true },
  '/staff/settings/barangays': { col: 'barangays', tab: 'settings', item: 'Barangays' },
};

/**
 * The A5 admin lists on a {@link fakeBackend}: list, create (FAQ), PATCH or PUT edits without a version check (as the
 * server), privacy verbs with a single GET. `touch` changes a row as someone else would. Specs only.
 */
export function fakeAdmin(api: ReturnType<typeof fakeBackend>) {
  const db = ADMIN();
  let n = 10;
  const meOf = (c: Call) => {
    const id = /^Bearer tok-([a-z0-9]+)-\d+$/.exec(c.headers['authorization'] ?? '')?.[1];
    return id ? (STAFF_ME[id as keyof typeof STAFF_ME] as StaffMe | undefined) : undefined;
  };
  const bump = (x: ContentItem) => {
    if (typeof x.version === 'number') x.version += 1;
    x.updated_at = new Date(Date.parse(String(x.updated_at ?? T0)) + 60_000).toISOString();
  };
  const day = (d: string, open: string | null, close: string | null) => ({
    day: d,
    open,
    close,
    closed: open === null,
    label: open ? open + ' – ' + close : 'No office hours',
  });
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const hours: Record<string, ReturnType<typeof day>[]> = {
    standard: DAYS.map((d, i) => (i < 4 ? day(d, '07:00', '18:00') : day(d, null, null))),
    five_day: DAYS.map((d, i) => (i < 5 ? day(d, '08:00', '17:00') : day(d, null, null))),
  };
  const hourVersions: Record<string, number> = { standard: 7, five_day: 7 };
  const branding = {
    app_name: 'Milagros',
    brand_line: 'Munisipalidad ng Milagros, Masbate',
    primary_color: '#1D4ED8',
    seal_file_id: null as string | null,
    seal_approved: false,
  };
  const uploads: { id: string; purpose: string }[] = [];
  const users = [
    {
      id: 'u-sa',
      person_id: 'sa',
      name: 'Super Admin',
      email: 'sa@milagros-admin.test',
      role: 'Super Admin',
      role_key: null,
      super_admin: true,
      scope: 'lgu' as 'lgu' | string[],
      tab_count: 14,
      disabled_at: null as string | null,
      version: 1,
      person: { tabs: {} as Record<string, unknown> },
    },
    {
      id: 'u-m2',
      person_id: 'mswdo2',
      name: 'MSWDO Staff 2',
      email: 'mswdo2@milagros-admin.test',
      role: 'MSWDO staff',
      role_key: 'mswdo-staff',
      super_admin: false,
      scope: ['Tawad', 'Bacolod'] as 'lgu' | string[],
      tab_count: 1,
      disabled_at: null as string | null,
      version: 1,
      person: { tabs: { tulong: { subs: ['applications'], items: { 'Medical AICS': ['View'] } } } as Record<string, unknown> },
    },
  ];
  const broadcasts: Record<string, unknown>[] = [];
  const deliveries = [
    {
      id: 'd1',
      at: '2026-10-04T12:59:46.671Z',
      status: 'no_device',
      transport: 'push',
      provider: 'mock',
      error: null,
      kind: 'request.released',
      title: 'Released',
      barangay: 'Tawad',
      broadcast_id: null,
    },
    {
      id: 'd2',
      at: '2026-10-04T10:53:31.169Z',
      status: 'sent',
      transport: 'push',
      provider: 'mock',
      error: null,
      kind: 'broadcast',
      title: 'Water interruption',
      barangay: 'Tawad',
      broadcast_id: 'bc-old',
    },
  ];
  api.on((c) => {
    // A5 broadcasts: a sending one gains 2 of 6 recipients on each read (list or single GET) and is Sent on the third;
    // every reply carries v1.1.5 `progress`; cancel; delivery log.
    const advance = (b: Record<string, unknown>) => {
      if (b['status'] !== 'Scheduled' || Date.parse(String(b['scheduled_at'])) > Date.now()) return;
      b['reads'] = Number(b['reads'] ?? 0) + 1;
      b['recipients'] = Number(b['reads']) * 2;
      b['delivery'] = { sent: Number(b['reads']), no_device: Number(b['reads']) };
      if (Number(b['reads']) >= 3) Object.assign(b, { status: 'Sent', sent_at: new Date().toISOString() });
    };
    const reply = ({ reads, ...b }: Record<string, unknown>) => {
      const split = reads !== undefined;
      const status = b['status'] === 'Cancelled' ? 'cancelled' : b['status'] === 'Sent' ? 'done' : split ? 'sending' : 'queued';
      const sent = Number(b['recipients'] ?? 0);
      const total = split ? 6 : status === 'done' ? sent : 0;
      return {
        ...b,
        progress: {
          status,
          total,
          sent,
          skipped: 0,
          failed: 0,
          pending: Math.max(0, total - sent),
          chunks_total: split ? 3 : 0,
          chunks_done: split ? Number(reads) : 0,
          chunks_failed: 0,
          percent: status === 'done' ? 100 : total ? Math.floor((sent / total) * 100) : 0,
        },
      };
    };
    if (c.path === '/staff/broadcasts' && c.method === 'GET') {
      broadcasts.forEach(advance);
      return { status: 200, body: { items: broadcasts.map(reply) } };
    }
    const one = /^\/staff\/broadcasts\/([^/]+)$/.exec(c.path);
    if (one && c.method === 'GET') {
      const b = broadcasts.find((x) => x['id'] === one[1]);
      if (!b) return envelope(404, 'NOT_FOUND');
      advance(b);
      return { status: 200, body: reply(b) };
    }
    if (c.path === '/staff/broadcasts' && c.method === 'POST') {
      const b = c.body as Record<string, unknown>;
      const x = {
        id: 'bc-' + n++,
        category: 'advisories',
        level: 'info',
        audience_barangays: [],
        ...b,
        audience: 'All barangays',
        status: 'Scheduled',
        scheduled_at: (b['scheduled_at'] as string) ?? new Date(Date.now() - 1000).toISOString(),
        sent_at: null,
        recipients: 0,
        created_by: 'Super Admin',
        created_at: new Date().toISOString(),
        delivery: {},
      };
      broadcasts.unshift(x);
      return { status: 201, body: reply(x) };
    }
    const cm = /^\/staff\/broadcasts\/([^/]+)\/cancel$/.exec(c.path);
    if (cm && c.method === 'POST') {
      const b = broadcasts.find((x) => x['id'] === cm[1]);
      if (!b) return envelope(404, 'NOT_FOUND');
      if (b['status'] !== 'Scheduled') return envelope(409, 'NOT_SCHEDULED', 'Already ' + b['status']);
      b['status'] = 'Cancelled';
      return { status: 200, body: b };
    }
    if (c.path === '/staff/delivery-log' && c.method === 'GET') {
      const q = new URLSearchParams(c.search);
      const rows = deliveries.filter(
        (d) => (!q.get('status') || d.status === q.get('status')) && (!q.get('broadcast_id') || d.broadcast_id === q.get('broadcast_id')),
      );
      const summary: Record<string, number> = { sent: 0, failed: 0, no_device: 0, muted: 0, paused: 0 };
      for (const d of deliveries.filter((d) => !q.get('broadcast_id') || d.broadcast_id === q.get('broadcast_id'))) summary[d.status] += 1;
      return { status: 200, body: { summary, items: rows.slice(0, Number(q.get('limit') ?? 100)) } };
    }
    // A5 admin users: list (include=access), single GET, apply-role, grants, patch, delete; expected_version checked.
    const um = /^\/staff\/users(?:\/([^/]+))?(?:\/(apply-role|grants))?$/.exec(c.path);
    if (um && meOf(c)) {
      if (!um[1] && c.method === 'GET') return { status: 200, body: { items: structuredClone(users), next_cursor: null } };
      const u = users.find((x) => x.id === um[1]);
      if (!u) return envelope(404, 'NOT_FOUND');
      if (c.method === 'GET') return { status: 200, body: structuredClone(u) };
      const b = (c.body ?? {}) as Record<string, unknown>;
      const ev = b['expected_version'] ?? Number(new URLSearchParams(c.search).get('expected_version'));
      if (ev !== u.version) return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this person');
      if (um[2] === 'apply-role')
        Object.assign(u, { role_key: b['role_key'], role: b['role_key'] === 'desk-clerk' ? 'Desk clerk' : String(b['role_key']) });
      else if (um[2] === 'grants') Object.assign(u, { scope: b['scope'], person: { tabs: b['tabs'] } });
      else if (c.method === 'PATCH') u.disabled_at = b['disabled'] ? T0 : null;
      else if (c.method === 'DELETE') {
        users.splice(users.indexOf(u), 1);
        return { status: 200, body: {} };
      }
      u.version += 1;
      return { status: 200, body: structuredClone(u) };
    }
    // A5 settings: office hours and branding (no version: plain PUT), seal uploads (portrait).
    // v1.1.5: each week has a version (`versions` on the GET, single GET per schedule, PUT checks expected_version).
    if (c.path === '/staff/directory/hours' && c.method === 'GET')
      return { status: 200, body: { ...structuredClone(hours), versions: { ...hourVersions } } };
    const hm = /^\/staff\/directory\/hours\/(standard|five_day)$/.exec(c.path);
    if (hm && c.method === 'GET')
      return { status: 200, body: { schedule: hm[1], days: structuredClone(hours[hm[1]]), version: hourVersions[hm[1]] } };
    if (hm && c.method === 'PUT') {
      const hb = c.body as { days: { day: string; open: string | null; close: string | null }[]; expected_version?: number };
      if (hb.expected_version !== undefined && hb.expected_version !== hourVersions[hm[1]])
        return envelope(409, 'VERSION_CONFLICT', 'Someone else changed these hours', {
          details: { expected: hb.expected_version, actual: hourVersions[hm[1]] },
        });
      hours[hm[1]] = hb.days.map((d) => day(d.day, d.open, d.close));
      hourVersions[hm[1]] += 1;
      return { status: 200, body: { schedule: hm[1], days: hours[hm[1]], version: hourVersions[hm[1]] } };
    }
    if (c.path === '/staff/settings/branding' && c.method === 'GET') return { status: 200, body: { ...branding } };
    if (c.path === '/staff/settings/branding' && c.method === 'PUT') {
      Object.assign(branding, c.body);
      return { status: 200, body: { ...branding } };
    }
    if (c.path === '/files' && c.method === 'POST') {
      const f = { id: 'f-seal-' + n++, purpose: String((c.body as FormData).get('purpose')) };
      uploads.push(f);
      return { status: 201, body: { id: f.id, purpose: f.purpose, size: 4 } };
    }
    if (/^\/files\/[^/]+\/url$/.test(c.path))
      return { status: 200, body: { url: 'http://files.test/x', path: '', expires_at: '2099-01-01T00:00:00.000Z' } };
    const base = Object.keys(PATHS).find((p) => c.path === p || c.path.startsWith(p + '/'));
    if (!base) return undefined;
    const me = meOf(c);
    if (!me) return undefined;
    const spec = PATHS[base];
    if (!can(me.person, spec.tab, spec.item, 'View')) return envelope(403, 'MISSING_ACTION', 'Needs View on ' + spec.item);
    const rows = db[spec.col];
    const key = (r: ContentItem) => String(spec.idKey ? r[spec.idKey] : r.id);
    const rest = c.path.slice(base.length).split('/').filter(Boolean);
    const b = { ...((c.body ?? {}) as Record<string, unknown>) };
    if (!rest.length && c.method === 'GET') {
      const st = new URLSearchParams(c.search).get('status');
      return { status: 200, body: { items: rows.filter((x) => !st || x.status === st), next_cursor: null } };
    }
    if (!rest.length && c.method === 'POST') {
      const x: ContentItem =
        spec.idKey === 'key'
          ? ({
              key: s(b['title'])
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-'),
              ...b,
              holders: [],
              version: 1,
              built_in: false,
            } as unknown as ContentItem)
          : { id: 'new-' + n++, ...b, updated_at: T0, edited_by: me.person.name };
      rows.push(x);
      return { status: 201, body: x };
    }
    const x = rows.find((r) => key(r) === decodeURIComponent(rest[0]));
    if (!x) return envelope(404, 'NOT_FOUND');
    if (!rest[1] && c.method === 'GET') return spec.one ? { status: 200, body: x } : envelope(404, 'NOT_FOUND', 'No single GET');
    const evq = new URLSearchParams(c.search).get('expected_version');
    const ev = b['expected_version'] ?? (evq === null ? undefined : Number(evq));
    delete b['expected_version'];
    if (spec.versioned && !rest[1] && ev !== undefined && ev !== x.version)
      return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this');
    if (!rest[1] && c.method === 'DELETE' && x['built_in']) return envelope(409, 'ROLE_BUILT_IN', 'Built-in role');
    if (!rest[1] && c.method === 'DELETE' && Array.isArray(x['holders']) && x['holders'].length)
      return envelope(409, 'ROLE_IN_USE', 'Held', { details: { holders: x['holders'] } });
    if (!rest[1] && (c.method === 'PATCH' || c.method === 'PUT')) {
      Object.assign(x, b, { edited_by: me.person.name, set_by: me.person.name, set_at: new Date().toISOString() });
      bump(x);
      return { status: 200, body: x };
    }
    if (!rest[1] && c.method === 'DELETE') {
      rows.splice(rows.indexOf(x), 1);
      return { status: 204, body: undefined };
    }
    if (c.method === 'POST' && rest[1]) {
      if (spec.versioned && ev !== undefined && ev !== x.version) return envelope(409, 'VERSION_CONFLICT', 'Someone else changed this');
      const to: Record<string, string> = { verify: 'Under Verification', complete: 'Released', decline: 'Rejected' };
      x.status = to[rest[1]] ?? x.status;
      (x['history'] as unknown[]).push({ what: x.status, note: b['note'], by: me.person.name, at: T0 });
      x['handled_by'] = me.person.name;
      bump(x);
      return { status: 200, body: x };
    }
    return undefined;
  });
  return {
    db,
    hours,
    hourVersions,
    branding,
    users,
    broadcasts,
    uploads,
    touch(col: string, id: string, change: Record<string, unknown>) {
      const x = db[col].find((r) => String(r.id ?? r['key'] ?? r['record']) === id)!;
      Object.assign(x, change);
      bump(x);
    },
  };
}
