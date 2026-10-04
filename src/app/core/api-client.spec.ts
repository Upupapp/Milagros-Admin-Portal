import { TestBed } from '@angular/core/testing';
import { API_CONFIG, resolveApiConfig } from './api-config';
import { ApiClient, ApiError, describeError, fieldProblems, toApiError } from './api-client';

const BASE = 'http://api.test/api/v1';

function client(baseUrl: string | null = BASE) {
  TestBed.configureTestingModule({ providers: [{ provide: API_CONFIG, useValue: baseUrl ? { mode: 'api', baseUrl } : { mode: 'local', baseUrl: null } }] });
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
  it('uses the API when a base URL is set, and local mode when it is not or the flag is on', () => {
    expect(resolveApiConfig({ apiBaseUrl: '/api/v1/', localMode: false })).toEqual({ mode: 'api', baseUrl: '/api/v1' });
    expect(resolveApiConfig({ apiBaseUrl: null, localMode: false })).toEqual({ mode: 'local', baseUrl: null });
    expect(resolveApiConfig({ apiBaseUrl: '  ', localMode: false }).mode).toBe('local');
    expect(resolveApiConfig({ apiBaseUrl: 'http://x/api/v1', localMode: true })).toEqual({ mode: 'local', baseUrl: null });
  });

  it('runs the unit tests and the production build in local mode by default', () => {
    expect(TestBed.inject(API_CONFIG).mode).toBe('local');
    expect(TestBed.inject(ApiClient).enabled).toBe(false);
  });
});

describe('the API client', () => {
  let s: ReturnType<typeof stub> | undefined;
  afterEach(() => s?.restore());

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
    expect(await api.post('/things', { a: 1 })).toEqual({ ok: true });
    const { url, init } = s.sent[0];
    const h = init.headers as Record<string, string>;
    expect(url).toBe(BASE + '/things');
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
    await api.post('/dev/auth/sign-in', {}, { anonymous: true });
    const h = s.sent[0].init.headers as Record<string, string>;
    expect(h['authorization']).toBeUndefined();
    expect(h['x-view-as']).toBeUndefined();
  });

  it('turns the error envelope into an ApiError with its code, message and details', async () => {
    const api = client();
    s = stub(400, { error: { code: 'VALIDATION_FAILED', message: 'Invalid body', details: [{ path: '/identifier', message: 'Required' }] } });
    const err = (await api.get('/x').catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code, err.serverMessage]).toEqual([400, 'VALIDATION_FAILED', 'Invalid body']);
    expect(fieldProblems(err)).toEqual([{ path: '/identifier', message: 'Required' }]);
    expect(describeError(err)).toBe('Some details need fixing. Required.');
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
    expect(describeError(err)).toBe('Something went wrong on the server (HTTP_502). Try again in a moment.');
  });

  it('reports an unreachable server as NETWORK', async () => {
    const api = client();
    const original = globalThis.fetch;
    globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    try {
      const err = (await api.get('/x').catch((e) => e)) as ApiError;
      expect([err.status, err.code]).toEqual([0, 'NETWORK']);
      expect(describeError(err)).toContain('cannot be reached');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('ends the session on a 401 only when the call carried a token', async () => {
    const api = client();
    const ended: string[] = [];
    api.onUnauthorized = (e) => ended.push(e.code);
    s = stub(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email/mobile or password' } });
    await api.post('/dev/auth/sign-in', {}, { anonymous: true }).catch(() => {});
    expect(ended).toEqual([]);
    s.restore();
    api.token = () => 'old';
    s = stub(401, { error: { code: 'TOKEN_EXPIRED', message: 'Token expired' } });
    await api.get('/staff/me').catch(() => {});
    expect(ended).toEqual(['TOKEN_EXPIRED']);
  });

  it('uses the portal’s own copy for known codes, and names the code otherwise', () => {
    expect(describeError(new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email/mobile or password'))).toBe('That email, mobile number, or password is not right.');
    expect(describeError(new ApiError(403, 'MISSING_ACTION', 'x'))).toBe('Your access does not include this action.');
    expect(describeError(new ApiError(409, 'SOMETHING_NEW', 'Server words'))).toBe('Server words (SOMETHING_NEW)');
    expect(describeError(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
});
