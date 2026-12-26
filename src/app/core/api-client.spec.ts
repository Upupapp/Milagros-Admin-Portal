import { ContentApi } from './content-api';
import { TestBed } from '@angular/core/testing';
import { API_CONFIG, resolveApiConfig } from './api-config';
import { ApiClient, ApiError, describeError, fieldLabel, fieldProblems, isStaleWrite, noSuchRecord, toApiError } from './api-client';
import { ResidentsApi } from './residents-api';
import { ReliefReviewApi } from './relief-review-api';
import { until } from '../../testing/until';

const BASE = 'http://api.test/api/v1';

function client(baseUrl: string | null = BASE) {
  TestBed.configureTestingModule({
    providers: [{ provide: API_CONFIG, useValue: baseUrl ? { mode: 'api', baseUrl } : { mode: 'local', baseUrl: null } }],
  });
  return TestBed.inject(ApiClient);
}

/** Replaces fetch with one reply and records what was sent. */
function stub(status: number, body: unknown, headers: Record<string, string> = {}) {
  const sent: { url: string; init: RequestInit }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  }) as typeof fetch;
  return { sent, restore: () => (globalThis.fetch = original) };
}

describe('API configuration', () => {
  it('refuses a consolidated connection configuration that would fall back to samples', () => {
    expect(() => resolveApiConfig({ apiBaseUrl: null, localMode: false, requireApi: true })).toThrow('An API connection is required');
    expect(() => resolveApiConfig({ apiBaseUrl: '/api/v1', localMode: true, requireApi: true })).toThrow('An API connection is required');
    expect(resolveApiConfig({ apiBaseUrl: '/api/v1', localMode: false, requireApi: true })).toEqual({ mode: 'api', baseUrl: '/api/v1' });
  });
  it('uses the API when a base URL is set, and local mode when it is not or the flag is on', () => {
    expect(resolveApiConfig({ apiBaseUrl: '/api/v1/', localMode: false })).toEqual({ mode: 'api', baseUrl: '/api/v1' });
    expect(resolveApiConfig({ apiBaseUrl: null, localMode: false })).toEqual({ mode: 'local', baseUrl: null });
    expect(resolveApiConfig({ apiBaseUrl: '  ', localMode: false }).mode).toBe('local');
    expect(resolveApiConfig({ apiBaseUrl: 'http://x/api/v1', localMode: true })).toEqual({ mode: 'local', baseUrl: null });
  });

  it('keeps the isolated legacy unit-test environment explicitly separate from the connected build', () => {
    expect(TestBed.inject(API_CONFIG).mode).toBe('local');
    expect(TestBed.inject(ApiClient).enabled).toBe(false);
  });
});

describe('the API client', () => {
  let s: ReturnType<typeof stub> | undefined;
  afterEach(() => s?.restore());

  it('does not redispatch an accountable review POST after a 401 even when session refresh is available', async () => {
    const api = client();
    api.token = () => 'initial';
    api.refreshSession = vi.fn().mockResolvedValue(true);
    api.onUnauthorized = vi.fn();
    s = stub(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } });
    await expect(
      TestBed.inject(ReliefReviewApi).record('request-one', {
        client_uuid: crypto.randomUUID(),
        expected_request_version: 1,
        expected_review_version: 0,
        disposition: 'needs_information',
        reason: 'Reason',
        source: 'Source',
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(s.sent).toHaveLength(1);
    expect(api.refreshSession).not.toHaveBeenCalled();
    expect(api.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('honors explicit no-redispatch when another request changed the token during the POST', async () => {
    const api = client();
    let token = 'initial';
    api.token = () => token;
    api.refreshSession = vi.fn().mockResolvedValue(true);
    api.onUnauthorized = vi.fn();
    const original = globalThis.fetch;
    const fetcher = vi.fn(async () => {
      token = 'changed';
      return new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }), { status: 401 });
    });
    globalThis.fetch = fetcher;
    try {
      await expect(api.post('/accountable-command', {}, { retryUnauthorized: false })).rejects.toMatchObject({ status: 401 });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(api.refreshSession).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('keeps preflight refresh before the first dispatch of an opted-out command', async () => {
    const api = client();
    let token = 'initial';
    api.token = () => token;
    api.tokenExpiring = () => true;
    api.refreshSession = vi.fn(async () => {
      token = 'renewed';
      return true;
    });
    s = stub(200, { ok: true });
    expect(await api.post('/accountable-command', {}, { retryUnauthorized: false })).toEqual({ ok: true });
    expect(api.refreshSession).toHaveBeenCalledTimes(1);
    expect(s.sent).toHaveLength(1);
    expect((s.sent[0].init.headers as Record<string, string>)['authorization']).toBe('Bearer renewed');
  });

  it('keeps the default one refresh and retry after a 401', async () => {
    const api = client();
    let token = 'initial';
    api.token = () => token;
    api.onUnauthorized = vi.fn();
    api.refreshSession = vi.fn(async () => {
      token = 'renewed';
      return true;
    });
    const original = globalThis.fetch;
    const tokens: string[] = [];
    globalThis.fetch = (async (_url, init) => {
      tokens.push((init?.headers as Record<string, string>)['authorization']);
      return tokens.length === 1
        ? new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }), { status: 401 })
        : new Response(JSON.stringify({ ok: true }));
    }) as typeof fetch;
    try {
      expect(await api.post('/default-command', {})).toEqual({ ok: true });
      expect(tokens).toEqual(['Bearer initial', 'Bearer renewed']);
      expect(api.refreshSession).toHaveBeenCalledTimes(1);
      expect(api.onUnauthorized).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('stops waiting for a renewal when the call’s own time is over; the renewal goes on, and nobody is signed out', async () => {
    const api = client();
    let token = 'initial',
      expiring = true,
      renew!: (ok: boolean) => void;
    api.token = () => token;
    api.tokenExpiring = () => expiring;
    api.onUnauthorized = vi.fn();
    api.refreshSession = vi.fn(() => new Promise<boolean>((resolve) => (renew = resolve)));
    const asked = vi.spyOn(api, 'refreshOnce');
    s = stub(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } });
    // Out of time before anything was sent, on a token about to expire.
    const limit = new AbortController(),
      waiting = api.get('/first-read', { signal: limit.signal });
    limit.abort(new DOMException('Timed out', 'TimeoutError'));
    await expect(waiting).rejects.toMatchObject({ code: 'NETWORK' });
    expect(s.sent).toHaveLength(0);
    // The page was left while a 401 was being answered with a renewal: the call joins the one under way.
    expiring = false;
    const left = new AbortController(),
      refused = api.get('/second-read', { signal: left.signal });
    await until(() => asked.mock.calls.length === 2);
    left.abort();
    await expect(refused).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.onUnauthorized).not.toHaveBeenCalled();
    // The one renewal is still good for whoever asks next.
    s.restore();
    s = stub(200, { ok: true });
    expiring = true;
    const next = api.get('/third-read', { signal: new AbortController().signal });
    token = 'renewed';
    renew(true);
    expect(await next).toEqual({ ok: true });
    expect((s.sent[0].init.headers as Record<string, string>)['authorization']).toBe('Bearer renewed');
    expect(api.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the default retry with a concurrently renewed token without another refresh', async () => {
    const api = client();
    let token = 'initial';
    api.token = () => token;
    api.refreshSession = vi.fn().mockResolvedValue(true);
    const original = globalThis.fetch;
    const tokens: string[] = [];
    globalThis.fetch = (async (_url, init) => {
      tokens.push((init?.headers as Record<string, string>)['authorization']);
      if (tokens.length === 1) {
        token = 'concurrent';
        return new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }), { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true }));
    }) as typeof fetch;
    try {
      expect(await api.get('/default-read')).toEqual({ ok: true });
      expect(tokens).toEqual(['Bearer initial', 'Bearer concurrent']);
      expect(api.refreshSession).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('joins the base URL, path and query, leaving out empty values', () => {
    const api = client();
    expect(api.url('/staff/users', { limit: 10, q: 'a b', cursor: undefined, x: null })).toBe(BASE + '/staff/users?limit=10&q=a+b');
    expect(api.url('staff/me')).toBe(BASE + '/staff/me');
  });

  it('refuses to call out in local mode', () => {
    const api = client(null);
    expect(() => api.url('/staff/me')).toThrow(ApiError);
  });

  it('sends the token, X-View-As and a JSON body, and reads the JSON reply', async () => {
    const api = client();
    api.token = () => 'abc';
    api.viewAs = () => 'mswdo2';
    s = stub(200, { ok: true }, { 'content-type': 'application/json' });
    // Looking as someone else is to look only (26 Dec 2026): nothing is sent but signing out and going on to another person.
    for (const save of [() => api.post('/things', { a: 1 }), () => api.patch('/things/1', {}), () => api.delete('/things/1')])
      await expect(save()).rejects.toMatchObject({ status: 403, code: 'VIEW_AS_READ_ONLY' });
    expect(s.sent.length).toBe(0);
    expect(describeError(new ApiError(403, 'VIEW_AS_READ_ONLY', ''))).toContain('nothing was saved');
    expect(await api.post('/staff/view-as/editor1', { a: 1 })).toEqual({ ok: true });
    const { url, init } = s.sent[0];
    const h = init.headers as Record<string, string>;
    expect(url).toBe(BASE + '/staff/view-as/editor1');
    expect(init.method).toBe('POST');
    expect(h['authorization']).toBe('Bearer abc');
    expect(h['x-view-as']).toBe('mswdo2');
    expect(h['content-type']).toBe('application/json');
    expect(init.body).toBe('{"a":1}');
  });

  it('leaves the token and view-as off an anonymous call', async () => {
    const api = client();
    api.token = () => 'abc';
    api.viewAs = () => 'mswdo2';
    s = stub(200, {});
    await api.post('/auth/sign-in', {}, { anonymous: true });
    const h = s.sent[0].init.headers as Record<string, string>;
    expect(h['authorization']).toBeUndefined();
    expect(h['x-view-as']).toBeUndefined();
  });

  it('turns the error envelope into an ApiError with its code, message and details', async () => {
    const api = client();
    s = stub(400, {
      error: { code: 'VALIDATION_FAILED', message: 'Invalid body', details: [{ path: '/identifier', message: 'Required' }] },
    });
    const err = (await api.get('/x').catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code, err.serverMessage]).toEqual([400, 'VALIDATION_FAILED', 'Invalid body']);
    expect(fieldProblems(err)).toEqual([{ path: '/identifier', message: 'Required' }]);
    // QA (10 Dec 2026): without labels the field is named from its path, and zod's wording is said plainly.
    expect(describeError(err)).toBe('Some details need fixing. Identifier: fill this in.');
  });

  it('names each field by its visible label when the form gives its labels', () => {
    const labels = {
      '/triage/notes': 'Private triage notes',
      '/triage/source': 'Triage source',
      '/triage/requirements/*/quantity': 'Required quantity {n}',
    };
    const failed = (...details: unknown[]) => new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', details);
    // zod's default wording, as the server sends it today.
    const today = failed({ path: '/triage/notes', message: 'Too small: expected string to have >=1 characters' });
    expect(describeError(today, labels)).toBe('Some details need fixing. Private triage notes: fill this in.');
    // A friendlier server sentence is kept, with the same path.
    const friendly = new ApiError(400, 'VALIDATION_FAILED', 'Add private triage notes', [
      { path: '/triage/notes', message: 'Add private triage notes', params: { origin: 'string', minimum: 1 } },
    ]);
    expect(describeError(friendly, labels)).toBe('Some details need fixing. Private triage notes: add private triage notes.');
    // Array items, several fields, limits and a dotted path.
    const many = failed(
      { path: '/triage/requirements/1/quantity', message: 'Too small: expected number to be >=1' },
      { path: 'triage.source', message: 'Too big: expected string to have <=1000 characters' },
    );
    expect(describeError(many, labels)).toBe(
      'Some details need fixing. Required quantity 2: enter 1 or more. Triage source: use 1000 characters or fewer.',
    );
    // A path the form has no label for, or no labels at all: named from the path, never zod's own words.
    expect(describeError(failed({ path: '/client_uuid', message: 'Invalid UUID' }), labels)).toBe(
      'Some details need fixing. Client uuid: enter a valid ID.',
    );
    expect(describeError(today)).toBe('Some details need fixing. Triage notes: fill this in.');
    // Every problem is named, and a server's own sentence is kept as it is.
    expect(
      describeError(
        failed(
          { path: '/content/authority', message: 'Authority is required' },
          { path: '/content/push_text', message: 'Equivalent push text is required' },
        ),
      ),
    ).toBe('Some details need fixing. Authority is required. Equivalent push text is required.');
    expect(fieldLabel('/triage/requirements/x/quantity', labels)).toBeNull();
    expect(fieldLabel('', labels)).toBeNull();
  });

  it('matches a label key written without the leading slash (20 Dec 2026: these forms never named the field)', () => {
    const labels = { scope: 'Barangays', role_key: 'Role', 'content.title': 'Title' };
    expect(fieldLabel('/scope', labels)).toBe('Barangays');
    expect(fieldLabel('role_key', labels)).toBe('Role');
    expect(fieldLabel('/content/title', labels)).toBe('Title');
    expect(fieldLabel('/scope/0', labels)).toBeNull();
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [{ path: '/scope', message: 'Unknown barangay: Nowhere' }]);
    expect(describeError(refused, labels)).toContain('Barangays');
  });

  it('says zod\'s "Invalid ISO datetime" as choosing a date and time, under the field\'s label (test matrix D2.5)', () => {
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
      { path: '/checked_at', message: 'Invalid ISO datetime' },
      { path: '/evidence', message: 'Required' },
    ]);
    expect(describeError(refused, { '/checked_at': 'Details checked on', '/evidence': 'How you checked' })).toBe(
      'Some details need fixing. Details checked on: choose a date and time. How you checked: fill this in.',
    );
    expect(describeError(refused)).toBe('Some details need fixing. Checked at: choose a date and time. Evidence: fill this in.');
  });

  it('names the missing triage items of TRIAGE_EVIDENCE_REQUIRED and DUPLICATE_REVIEW_REQUIRED when labels are given', () => {
    const labels = {
      '/triage/location_reviewed': 'Reviewed location_reviewed',
      '/triage/requirements': 'Required capability',
      '/triage/duplicates_checked': 'Reviewed duplicates_checked',
    };
    const evidence = new ApiError(
      400,
      'TRIAGE_EVIDENCE_REQUIRED',
      'Before validating: confirm the location was reviewed; add at least one capability requirement',
      [
        { path: '/triage/location_reviewed', message: 'Confirm the location was reviewed' },
        { path: '/triage/requirements', message: 'Add at least one capability requirement' },
      ],
    );
    expect(describeError(evidence, labels)).toBe(
      'Some details need fixing. Reviewed location_reviewed: confirm the location was reviewed. Required capability: add at least one capability requirement.',
    );
    const dup = new ApiError(400, 'DUPLICATE_REVIEW_REQUIRED', 'Confirm duplicates were checked before recording triage', [
      { path: '/triage/duplicates_checked', message: 'Confirm duplicates were checked' },
    ]);
    expect(describeError(dup, labels)).toBe('Some details need fixing. Reviewed duplicates_checked: confirm duplicates were checked.');
    // Without labels the server's sentence is shown, as before.
    expect(describeError(dup)).toBe('Confirm duplicates were checked before recording triage');
  });

  it('keeps a problem the form has no label for beside the labelled ones (E2E 10 Dec 2026, refused dispatch)', () => {
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
      { path: '/resources', message: 'Too small: expected array to have >=1 items' },
      { path: '/lead_person_id', message: 'Too small: expected string to have >=1 characters' },
      { path: '/instructions', message: 'Required' },
    ]);
    expect(describeError(refused, { '/lead_person_id': 'Team lead', '/instructions': 'Instructions' })).toBe(
      'Some details need fixing. Resources: add at least 1. Team lead: fill this in. Instructions: fill this in.',
    );
    expect(describeError(refused, { '/resources': 'Choose teams', '/lead_person_id': 'Team lead', '/instructions': 'Instructions' })).toBe(
      'Some details need fixing. Choose teams: add at least 1. Team lead: fill this in. Instructions: fill this in.',
    );
  });

  it('never shows a field key the server names in brackets (final run, 11 Dec 2026)', () => {
    const refused = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
      { path: '/due_on', message: 'Give the due date (due_on) as YYYY-MM-DD' },
    ]);
    expect(describeError(refused, { '/due_on': 'Due date' })).toBe('Some details need fixing. Due date: choose a date.');
    expect(describeError(refused)).toBe('Some details need fixing. Due on: choose a date.');
    const keyed = new ApiError(400, 'VALIDATION_FAILED', 'Invalid body', [
      { path: '/owner_person_id', message: 'Choose the owner (owner_person_id) from the list' },
    ]);
    expect(describeError(keyed)).toBe('Some details need fixing. Choose the owner from the list.');
  });

  it('reads Retry-After on a 429', async () => {
    const api = client();
    s = stub(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { 'retry-after': '42' });
    const err = (await api.get('/x').catch((e) => e)) as ApiError;
    expect(err.retryAfter).toBe(42);
    expect(describeError(err)).toBe('Too many tries. Wait 42 seconds and try again.');
  });

  it('still gives an ApiError when the body is not an envelope', async () => {
    const err = await toApiError(new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' }));
    expect([err.status, err.code]).toEqual([502, 'HTTP_502']);
    expect(describeError(err)).toBe('Something went wrong. Please try again, or contact the system administrator.');
  });

  it('reports an unreachable server as NETWORK', async () => {
    const api = client();
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    try {
      const err = (await api.get('/x').catch((e) => e)) as ApiError;
      expect([err.status, err.code]).toEqual([0, 'NETWORK']);
      expect(describeError(err)).toContain("can't be reached");
    } finally {
      globalThis.fetch = original;
    }
  });

  it('ends the session on a 401 only when the call carried a token', async () => {
    const api = client();
    const ended: string[] = [];
    api.onUnauthorized = (e) => ended.push(e.code);
    s = stub(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email/mobile or password' } });
    await api.post('/auth/sign-in', {}, { anonymous: true }).catch(() => {});
    expect(ended).toEqual([]);
    s.restore();
    api.token = () => 'old';
    s = stub(401, { error: { code: 'TOKEN_EXPIRED', message: 'Token expired' } });
    await api.get('/staff/me').catch(() => {});
    expect(ended).toEqual(['TOKEN_EXPIRED']);
  });

  it('uses the portal’s own copy for known codes, else the server’s words, and never shows a code (QA9-01)', () => {
    expect(describeError(new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email/mobile or password'))).toBe(
      'That email, mobile number, or password is not right.',
    );
    expect(describeError(new ApiError(403, 'MISSING_ACTION', 'x'))).toBe('Your access does not include this action.');
    expect(describeError(new ApiError(409, 'SOMETHING_NEW', 'Server words'))).toBe('Server words');
    expect(describeError(new ApiError(409, 'SOMETHING_NEW', ''))).toBe(
      'Something went wrong. Please try again, or contact the system administrator.',
    );
    expect(describeError(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
});

describe('duplicate commands actual transport', () => {
  for (const command of ['resolve', 'reopen'] as const) {
    const send = (guard: () => boolean) => {
      const residents = TestBed.inject(ResidentsApi);
      return command === 'resolve'
        ? residents.resolve('pair', 'same', 7, false, guard)
        : residents.reopen('pair', 'Reviewed reopening reason', guard);
    };
    for (const changedToken of [false, true])
      it(`${command}: 401 never repeats (changed token ${changedToken})`, async () => {
        const api = client();
        let token = 'initial';
        api.token = () => token;
        api.refreshSession = vi.fn().mockResolvedValue(true);
        const original = globalThis.fetch;
        const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => {
          if (changedToken) token = 'changed';
          return new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }), { status: 401 });
        });
        globalThis.fetch = fetcher;
        try {
          await expect(send(() => true)).rejects.toMatchObject({ status: 401 });
          expect(fetcher).toHaveBeenCalledTimes(1);
          expect(api.refreshSession).not.toHaveBeenCalled();
          const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
          expect(body).toEqual(
            command === 'resolve'
              ? { decision: 'same', merge_requests: false, expected_version: 7 }
              : { reason: 'Reviewed reopening reason' },
          );
        } finally {
          globalThis.fetch = original;
        }
      });
    for (const change of ['actor', 'viewAs', 'logout', 'cancel'])
      it(`${command}: delayed refresh ${change} prevents dispatch`, async () => {
        const api = client();
        let token: string | null = 'initial',
          context = 'reviewed';
        api.token = () => token;
        api.tokenExpiring = () => true;
        let release!: (value: boolean) => void;
        api.refreshSession = () => new Promise<boolean>((resolve) => (release = resolve));
        const original = globalThis.fetch;
        const fetcher = vi.fn();
        globalThis.fetch = fetcher;
        try {
          const pending = send(() => context === 'reviewed');
          context = change;
          if (change === 'logout') token = null;
          if (change === 'viewAs') api.viewAs = () => 'replacement';
          release(true);
          await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
          expect(fetcher).not.toHaveBeenCalled();
        } finally {
          globalThis.fetch = original;
        }
      });
  }
});

describe('support Reply actual transport', () => {
  it('does not replay a Reply401 after the token changes', async () => {
    const api = client();
    let token = 'first';
    api.token = () => token;
    api.refreshSession = vi.fn().mockResolvedValue(true);
    const original = globalThis.fetch;
    const send = vi.fn(async () => {
      token = 'replacement';
      return new Response(JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }), { status: 401 });
    });
    globalThis.fetch = send;
    try {
      await expect(
        TestBed.inject(ContentApi).act(
          '/staff/problem-reports',
          'report',
          'reply',
          { text: 'A single reviewed reply' },
          undefined,
          () => true,
        ),
      ).rejects.toMatchObject({ status: 401 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(api.refreshSession).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
  it('rechecks Reply context after delayed refresh before sending', async () => {
    const api = client();
    api.token = () => 'first';
    api.tokenExpiring = () => true;
    let current = true,
      release!: (value: boolean) => void;
    api.refreshSession = () => new Promise((resolve) => (release = resolve));
    const original = globalThis.fetch;
    const send = vi.fn();
    globalThis.fetch = send;
    try {
      const pending = TestBed.inject(ContentApi).act(
        '/staff/problem-reports',
        'report',
        'reply',
        { text: 'A single reviewed reply' },
        undefined,
        () => current,
      );
      current = false;
      release(true);
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(send).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('isStaleWrite (QA, 10 Dec 2026)', () => {
  it('is true only for a 409 that says the record changed, never for a rule the server applied', () => {
    expect(isStaleWrite(new ApiError(409, 'VERSION_CONFLICT', ''))).toBe(true);
    expect(isStaleWrite(new ApiError(409, 'CLOSURE_DEPENDENCY_CHANGED', ''))).toBe(true);
    expect(isStaleWrite(new ApiError(409, 'ADVISORY_APPROVAL_STALE', ''))).toBe(true);
    expect(isStaleWrite(new ApiError(409, 'RESPONDER_ALREADY_ALLOCATED', ''))).toBe(false);
    expect(isStaleWrite(new ApiError(409, 'ADVISORY_NOT_CURRENT', ''))).toBe(false);
    expect(isStaleWrite(new ApiError(400, 'VERSION_CONFLICT', ''))).toBe(false);
    expect(isStaleWrite(new Error('x'))).toBe(false);
  });
  it('says the command refusals in plain words', () => {
    expect(describeError(new ApiError(409, 'RESPONDER_ALREADY_ALLOCATED', 'A deployed responder/driver is already allocated'))).toContain(
      'still assigned to another incident',
    );
    expect(describeError(new ApiError(409, 'RESOURCE_ALLOCATED', 'Cancel/release active allocations'))).toContain('out on an incident');
  });
  it('names the closure field a refused closure needs, never the server’s words (E2E 11 Dec 2026)', () => {
    const labels = { '/closure/exception': 'Why some proof is missing' };
    const proof = describeError(
      new ApiError(400, 'CLOSURE_EVIDENCE_REQUIRED', 'Provide response originals or an explicit justified exception'),
      labels,
    );
    expect(proof).toContain('Why some proof is missing: fill this in.');
    expect(proof).not.toContain('originals');
    expect(proof).not.toContain('CLOSURE_EVIDENCE_REQUIRED');
    expect(describeError(new ApiError(400, 'CLOSURE_COUNT_REQUIRED', 'Record assisted people, including explicit zero'))).toBe(
      'Some details need fixing. People assisted: enter a number, 0 if none.',
    );
    expect(
      describeError(new ApiError(409, 'RESPONSE_REQUIRED', 'Record response, or reviewed duplicate/not-actionable exception')),
    ).toContain('once the response has started');
    expect(describeError(new ApiError(400, 'NO_HANDOFF_REASON_REQUIRED', 'Explain why receiving handoff does not apply'))).toContain(
      'Why not (under “Did another office take in people from this incident?”): fill this in.',
    );
  });
});

describe('A link that leads to no record (edge cases N1 to N18, 25 Dec 2026)', () => {
  const about = (path: string, status = 400) => new ApiError(status, 'VALIDATION_FAILED', 'Invalid', [{ path, message: 'Invalid uuid' }]);
  it('is a record that is not there, or an id the server cannot read', () => {
    expect(noSuchRecord(new ApiError(404, 'NOT_FOUND', ''))).toBe(true);
    expect(noSuchRecord(about('/id'))).toBe(true);
    expect(noSuchRecord(about('/params/id', 422))).toBe(true);
    expect(noSuchRecord(new ApiError(400, 'VALIDATION_FAILED', ''))).toBe(true);
    expect(noSuchRecord(about('/lot_id'), 'lot_id')).toBe(true);
  });
  it('is never a refused field, a missing access, a lost connection or a server fault', () => {
    expect(noSuchRecord(about('/title'))).toBe(false);
    expect(noSuchRecord(about('/lot_id'))).toBe(false);
    for (const status of [0, 401, 403, 409, 500]) expect(noSuchRecord(new ApiError(status, 'X', ''))).toBe(false);
    expect(noSuchRecord(new Error('x'))).toBe(false);
  });
});
