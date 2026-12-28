import { overLimit } from './server-limits';
import { STAFF_ME } from './staff-me.fixtures';

/** One call the portal made to the fake backend. */
export interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
  /** The query string, e.g. `?status=open&limit=20` (empty when none). */
  search: string;
}

/** `after`: the answer is held back until this resolves, to look at the page while it waits. */
type Reply = { status: number; body?: unknown; headers?: Record<string, string>; after?: Promise<unknown> };
type Handler = (call: Call) => Reply | undefined;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
/** A staff account as the list and its own address give it: the same row in both, with every field the server always sends. */
const account = (m: (typeof STAFF_ME)[keyof typeof STAFF_ME]) => ({
  id: m.person.id,
  person_id: m.person.id,
  name: m.person.name,
  email: m.person.id + '@milagros-admin.test',
  role: m.person.role,
  role_key: m.person.roleKey ?? null,
  super_admin: m.person.superAdmin,
  scope: m.person.scope,
  tab_count: Object.keys(m.person.tabs).length,
  disabled_at: null,
  version: 1,
});
export const envelope = (status: number, code: string, message = code, extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: { error: { code, message, ...extra } },
});

/**
 * A stand-in for the Milagros backend's mock auth and access routes, built from the captured `/staff/me`
 * fixtures. Replaces `fetch` for one spec; `restore()` puts it back. Specs only.
 */
export function fakeBackend(base = 'http://api.test/api/v1') {
  const calls: Call[] = [];
  const tokens = new Map<string, string>(); // token → person id
  const revoked = new Set<string>(); // tokens signed out with POST /auth/sign-out
  const refreshTokens = new Map<string, string>(); // live refresh token → person id
  const spent = new Map<string, string>(); // refresh tokens already used once → person id
  const expired = new Set<string>(); // access tokens past their expiry
  let r = 0;
  const issue = (id: string) => {
    const t = 'tok-' + id + '-' + ++n;
    const rt = 'rt-' + id + '-' + ++r;
    tokens.set(t, id);
    refreshTokens.set(rt, id);
    return {
      token: t,
      token_type: 'Bearer',
      expires_at: '2099-01-01T00:00:00.000Z',
      refresh_token: rt,
      refresh_expires_at: '2099-02-01T00:00:00.000Z',
      session_id: 's-' + id,
    };
  };
  const extra: Handler[] = [];
  let n = 0;

  const route: Handler = (c) => {
    // As the real server: a page larger than it gives is refused, whatever a spec answers for that list.
    if (c.method === 'GET' && overLimit(c.path, new URLSearchParams(c.search).get('limit'))) return envelope(400, 'VALIDATION_FAILED');
    for (const h of extra) {
      const r = h(c);
      if (r) return r;
    }
    if (c.method === 'POST' && c.path === '/auth/refresh') {
      const rt = (c.body as { refresh_token?: string })?.refresh_token ?? '';
      if (spent.has(rt)) {
        // A spent token presented again closes that person's session, as the backend does.
        const id = spent.get(rt)!;
        for (const [k, v] of refreshTokens) if (v === id) refreshTokens.delete(k);
        for (const [k, v] of tokens) if (v === id) tokens.delete(k);
        return envelope(401, 'REFRESH_REUSED');
      }
      const id = refreshTokens.get(rt);
      if (!id) return envelope(401, 'REFRESH_INVALID');
      refreshTokens.delete(rt);
      spent.set(rt, id);
      return {
        status: 200,
        body: {
          ...issue(id),
          user: { id: 'u-' + id, kind: 'staff', display_name: STAFF_ME[id as keyof typeof STAFF_ME].person.name, person_id: id },
        },
      };
    }
    if (c.method === 'POST' && c.path === '/auth/sign-out') {
      const auth = c.headers['authorization'];
      const had = !!auth && tokens.delete(auth.slice(7));
      if (had) revoked.add(auth!.slice(7));
      return { status: 200, body: { signed_out: had ? 'session' : 'none', devices_removed: 0 } };
    }
    if (c.method === 'POST' && c.path === '/auth/sign-in') {
      if ((c.body as { method?: string })?.method !== 'password') return envelope(422, 'VALIDATION_FAILED');
      const { identifier, password } = (c.body ?? {}) as { identifier?: string; password?: string };
      const id = identifier?.replace(/@milagros-admin\.test$/, '') ?? '';
      if (identifier === 'sample.resident19@example.com' && password === 'demo') {
        const t = 'tok-citizen';
        return {
          status: 200,
          body: {
            token: t,
            token_type: 'Bearer',
            expires_at: '2099-01-01T00:00:00.000Z',
            user: { id: 'u-c', kind: 'citizen', display_name: 'Sample Resident 19' },
          },
        };
      }
      if (!(id in STAFF_ME) || password !== 'demo') return envelope(401, 'INVALID_CREDENTIALS', 'Wrong email/mobile or password');
      return {
        status: 200,
        body: {
          ...issue(id),
          user: { id: 'u-' + id, kind: 'staff', display_name: STAFF_ME[id as keyof typeof STAFF_ME].person.name, person_id: id },
        },
      };
    }
    if (c.method === 'GET' && c.path === '/auth/methods')
      return {
        status: 200,
        body: {
          provider: 'mock',
          password: true,
          phone_otp: true,
          refresh: true,
          dev_accounts: { items: Object.keys(STAFF_ME).map((id) => ({ kind: 'staff', email: id + '@milagros-admin.test' })) },
        },
      };
    if (c.method === 'GET' && c.path === '/dev/users')
      return {
        status: 200,
        body: { password: 'demo', staff: Object.keys(STAFF_ME).map((id) => ({ person_id: id, email: id + '@milagros-admin.test' })) },
      };

    const auth = c.headers['authorization'];
    const who = auth?.startsWith('Bearer ') ? tokens.get(auth.slice(7)) : undefined;
    if (who && expired.has(auth!.slice(7))) return envelope(401, 'TOKEN_EXPIRED');
    if (!who)
      return auth && revoked.has(auth.slice(7))
        ? envelope(401, 'SESSION_REVOKED')
        : envelope(401, auth ? 'INVALID_TOKEN' : 'UNAUTHORIZED', 'Invalid token');
    const me = STAFF_ME[who as keyof typeof STAFF_ME];
    const viewAs = c.headers['x-view-as'];
    if (viewAs && !me.person.superAdmin) return envelope(403, 'VIEW_AS_FORBIDDEN');
    if (c.method === 'GET' && c.path === '/staff/me') {
      if (viewAs) {
        const other = STAFF_ME[viewAs as keyof typeof STAFF_ME];
        if (!other) return envelope(404, 'NOT_FOUND');
        return {
          status: 200,
          body: { ...other, viewing_as: { person_id: viewAs, name: other.person.name }, actor: { person_id: who, name: me.person.name } },
        };
      }
      return { status: 200, body: me };
    }
    if (c.method === 'POST' && c.path.startsWith('/staff/view-as/')) {
      if (!me.person.superAdmin) return envelope(403, 'VIEW_AS_FORBIDDEN');
      const id = decodeURIComponent(c.path.split('/').pop()!);
      const other = STAFF_ME[id as keyof typeof STAFF_ME];
      return other
        ? {
            status: 200,
            body: { ...other, viewing_as: { person_id: id, name: other.person.name }, actor: { person_id: who, name: me.person.name } },
          }
        : envelope(404, 'NOT_FOUND');
    }
    if (c.method === 'GET' && c.path === '/staff/users') {
      if (!me.person.superAdmin) return envelope(403, 'NO_ACCESS');
      const access = new URLSearchParams(c.search).get('include') === 'access';
      return {
        status: 200,
        body: {
          items: Object.values(STAFF_ME).map((m) => ({ ...account(m), ...(access ? { person: m.person } : {}) })),
          next_cursor: null,
        },
      };
    }
    if (c.method === 'GET' && c.path.startsWith('/staff/users/')) {
      const id = decodeURIComponent(c.path.split('/').pop()!);
      const other = STAFF_ME[id as keyof typeof STAFF_ME];
      return other ? { status: 200, body: { ...account(other), person: other.person } } : envelope(404, 'NOT_FOUND');
    }
    return envelope(404, 'NOT_FOUND', `Route ${c.method} ${c.path} not found`);
  };

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const full = url.origin + url.pathname;
    if (!full.startsWith(base)) throw new TypeError('fetch failed');
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const call: Call = {
      method: init.method ?? 'GET',
      path: full.slice(base.length),
      headers,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof FormData ? init.body : undefined,
      search: url.search,
    };
    calls.push(call);
    const r = route(call)!;
    if (r.after) await r.after;
    return json(r.status, r.body, r.headers);
  }) as typeof fetch;

  return {
    base,
    calls,
    /** Answers matching calls before the built-in routes (`first`: before the other added handlers too). */
    on(h: Handler, first = false) {
      if (first) extra.unshift(h);
      else extra.push(h);
    },
    /** Counts of refresh calls, for single-flight checks. */
    get refreshes() {
      return calls.filter((c) => c.path === '/auth/refresh').length;
    },
    /** Ends every session: access and refresh tokens stop working. */
    expireAll() {
      tokens.clear();
      refreshTokens.clear();
    },
    /** Every access token issued so far has expired (12 h passed); refresh tokens still work. */
    expireAccess() {
      for (const t of tokens.keys()) expired.add(t);
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}
