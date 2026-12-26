import type { PermissionUserDetail } from '../app/core/admin-permissions-api';
import type { AccessItem } from '../app/core/office-access-api';
import type { StaffRoleOption } from '../app/core/staff-create-api';
import { type Call, envelope, fakeBackend } from './fake-api';

type Api = ReturnType<typeof fakeBackend>;
type Reply = ReturnType<typeof envelope>;

/** The line dropped: no answer ever comes. */
export const lost = (): never => {
  throw new TypeError('fetch failed');
};

const MDRRMO = 'Municipal Disaster Risk Reduction and Management Office';
const VIEW = ['View'];
/** The Sakuna pages of a role, each with what may be done there. */
const sakuna = (items: Record<string, string[]>, subs: string[]) => ({ sakuna: { subs, items } });
const ROLES = (): StaffRoleOption[] => [
  {
    key: 'treasury-clerk',
    title: 'Treasury clerk',
    office: 'Municipal Treasury Office',
    scope: 'lgu',
    grant: { dashboard: { subs: [], items: {} } },
  },
  {
    key: 'mdrrmo-staff',
    title: 'MDRRMO staff',
    office: MDRRMO,
    scope: 'lgu',
    grant: sakuna({ 'Evacuee monitoring': ['View', 'Check in'], 'Relief & logistics': VIEW, 'Damage & needs': VIEW }, [
      'evacuee-monitoring',
      'relief-and-logistics',
      'damage-and-needs',
    ]),
  },
  {
    key: 'damage-assessor',
    title: 'Damage assessor',
    office: MDRRMO,
    scope: 'lgu',
    grant: sakuna({ 'Damage & needs': VIEW, 'Coordination directory': VIEW }, ['damage-and-needs', 'coordination-directory']),
  },
  { key: 'barangay-secretary', title: 'Barangay Secretary', office: '', scope: 'barangay', grant: { dashboard: { subs: [], items: {} } } },
  { key: 'barangay-treasurer', title: 'Barangay Treasurer', office: '', scope: 'barangay', grant: { dashboard: { subs: [], items: {} } } },
];
export const PLACES = [
  { id: 'b1', name: 'Bacolod' },
  { id: 'b2', name: 'Tawad' },
  { id: 'b3', name: 'Bara' },
  { id: 'b4', name: 'Bonbon' },
];
const OFFICES = [
  { id: 'o1', name: MDRRMO },
  { id: 'o2', name: 'Municipal Treasury Office' },
];
const LISTS: Record<string, string> = {
  '/staff/command-office-access': 'command',
  '/staff/alert-office-access': 'alert',
  '/staff/damage-office-access': 'damage',
  '/staff/report-office-access': 'report',
  '/staff/evacuation-office-access': 'evacuation',
  '/staff/relief-access': 'relief',
};

/**
 * A small staff server for Create staff account: accounts, roles, offices and emergency contacts that remember what was
 * sent, with the refusals of the real one (Milagros-Backend access/admin.ts). Specs only.
 */
export function fakeNewStaff(api: Api) {
  const people: PermissionUserDetail[] = [];
  const holdings: Record<string, AccessItem[]> = {};
  const contacts = new Map<string, { version: number; scope: Record<string, unknown> | null }>();
  const waiting: { method: string; path: RegExp; how: (answer: () => Reply, call: Call) => Reply }[] = [];
  let n = 0;

  const server = {
    people,
    roles: ROLES(),
    contacts,
    holdings,
    /** Who signs people in; undefined: `/auth/methods` gives no answer. */
    provider: 'mock' as 'mock' | 'firebase' | 'none' | undefined,
    /** What a newer server says itself. */
    staff_accounts: undefined as boolean | undefined,
    grant: true,
    add(name: string, email: string | null, more: Partial<PermissionUserDetail> = {}): PermissionUserDetail {
      const id = 'x' + ++n;
      const p: PermissionUserDetail = {
        id: 'u-' + id,
        person_id: id,
        name,
        email,
        role: 'Custom',
        role_key: null,
        super_admin: false,
        scope: [],
        tab_count: 0,
        disabled_at: null,
        demo: false,
        version: 1,
        person: { id, name, role: 'Custom', superAdmin: false, scope: [], tabs: {} },
        ...more,
      };
      people.push(p);
      return p;
    },
    /** Their offices and places on one Sakuna page. */
    hold(domain: string, person_id: string, more: Partial<AccessItem>) {
      (holdings[domain] ??= []).push({ person_id, office_ids: [], version: 1, updated_at: '2026-12-26T00:00:00Z', ...more } as AccessItem);
    },
    /** The next call to an address is answered by `how`; `answer` is what the server would have done. */
    next(method: string, path: RegExp, how: (answer: () => Reply, call: Call) => Reply) {
      waiting.push({ method, path, how });
    },
    /** What was sent to an address. */
    sent: (method: string, path: RegExp) => api.calls.filter((c) => c.method === method && path.test(c.path)).map((c) => c.body),
  };
  const find = (id: string) => people.find((p) => p.id === id || p.person_id === id);
  const names = (scope: unknown) =>
    Array.isArray(scope) ? scope.map((x) => PLACES.find((b) => b.id === x || b.name === x)?.name ?? String(x)) : ('lgu' as const);

  function answer(c: Call): Reply | undefined {
    const body = (c.body ?? {}) as Record<string, unknown>;
    const last = decodeURIComponent(c.path.split('/').pop()!);
    const at = c.method + ' ' + c.path;
    if (at === 'GET /auth/methods') {
      if (!server.provider) return lost();
      return { status: 200, body: { provider: server.provider, password: true, staff_accounts: server.staff_accounts } };
    }
    if (at === 'GET /barangays') return { status: 200, body: { items: PLACES } };
    if (!c.headers['authorization']) return undefined;
    if (at === 'GET /staff/roles') return { status: 200, body: { items: server.roles } };
    if (at === 'GET /staff/access/catalog')
      return {
        status: 200,
        body: {
          schema_version: 1,
          server_time: '2026-12-26T00:00:00Z',
          capabilities: { grant: server.grant, revoke: true },
          tabs: [],
          barangays: PLACES,
        },
      };
    if (at === 'GET /staff/users') return { status: 200, body: { items: people.map(({ person: _, ...p }) => p), next_cursor: null } };
    if (at === 'POST /staff/users') {
      const same = (a: string | null, b: unknown) => (a ?? '').toLowerCase() === String(b).toLowerCase();
      if (people.some((p) => same(p.name, body['name']))) return envelope(409, 'NAME_TAKEN');
      if (people.some((p) => same(p.email, body['email']))) return envelope(409, 'DUPLICATE');
      if (server.provider !== 'mock') return envelope(501, 'NOT_SUPPORTED');
      const p = server.add(String(body['name']), String(body['email']), { role: String(body['role_title'] || 'Custom') });
      return { status: 201, body: p };
    }
    if (/^POST \/staff\/users\/[^/]+\/apply-role$/.test(at) || /^PUT \/staff\/users\/[^/]+\/grants$/.test(at)) {
      const p = find(decodeURIComponent(c.path.split('/')[3]))!;
      if (p.version !== body['expected_version']) return envelope(409, 'VERSION_CONFLICT');
      if (c.method === 'PUT') {
        p.scope = p.person.scope = names(body['scope']);
        p.person.tabs = body['tabs'] as PermissionUserDetail['person']['tabs'];
      } else {
        const role = server.roles.find((r) => r.key === body['role_key']);
        if (!role) return envelope(404, 'NOT_FOUND');
        p.role = p.person.role = role.title;
        p.role_key = role.key;
        p.person.tabs = role.grant ?? {};
        p.scope = p.person.scope = role.scope === 'lgu' ? 'lgu' : body['barangays'] ? names(body['barangays']) : p.scope;
      }
      p.tab_count = Object.keys(p.person.tabs).length;
      p.version++;
      return { status: 200, body: p };
    }
    if (c.method === 'GET' && c.path.startsWith('/staff/users/')) {
      const p = find(last);
      return p ? { status: 200, body: p } : envelope(404, 'NOT_FOUND');
    }
    if (at === 'GET /staff/coordination-context') return { status: 200, body: { choices: { offices: OFFICES } } };
    if (c.path.startsWith('/staff/coordination-access/')) {
      const now = contacts.get(last) ?? { version: 0, scope: null };
      if (c.method === 'PUT') {
        const { expected_version: _, ...scope } = body;
        contacts.set(last, { version: now.version + 1, scope });
      }
      return { status: 200, body: { person_id: last, ...(contacts.get(last) ?? now) } };
    }
    if (c.method === 'GET' && LISTS[c.path])
      return { status: 200, body: { items: holdings[LISTS[c.path]] ?? [], offices: OFFICES, next_cursor: null } };
    if (c.path.startsWith('/staff/relief-access-targets/'))
      return { status: 200, body: { target: { profile_id: last }, access: { version: 0, office_ids: [], warehouse_ids: [] } } };
    const list = Object.keys(LISTS).find((x) => c.path.startsWith(x + '/'));
    if (c.method === 'PUT' && list) {
      const { expected_version, ...held } = body;
      holdings[LISTS[list]] = (holdings[LISTS[list]] ?? []).filter((h) => h.person_id !== last);
      server.hold(LISTS[list], last, { ...held, version: Number(expected_version) + 1 });
      return { status: 200, body: { version: Number(expected_version) + 1 } };
    }
    return undefined;
  }

  api.on((c) => {
    const i = waiting.findIndex((w) => w.method === c.method && w.path.test(c.path));
    if (i < 0) return answer(c);
    const [w] = waiting.splice(i, 1);
    return w.how(() => answer(c)!, c);
  }, true);
  return server;
}
