import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { validatePortalConfig, loadPortalConfig, startConnectedPortal, showPortalConfigurationLoading, showPortalConfigurationError, CONFIG_MAX_BYTES } from '../src/app/core/portal-config.ts';
const response = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const valid = { schemaVersion: 1, apiBaseUrl: '/api/v1' };

test('loading retains the Angular host, and the error notice contains only fixed text', () => {
  const dom = new JSDOM('<body><app-root></app-root></body>');
  try { const doc = dom.window.document; showPortalConfigurationLoading(doc); assert(doc.querySelector('app-root main[role=status]')); showPortalConfigurationError(doc); assert(doc.querySelector('main[role=alert] h1')); assert.equal(doc.querySelectorAll('script,input,button').length, 0); assert(!doc.body.textContent.includes('https:')); assert.equal(doc.querySelector('app-root'), null); } finally { dom.window.close(); }
});

test('only explicit relative API root or canonical HTTPS API origin is accepted', () => {
  assert.deepEqual(validatePortalConfig(valid), valid);
  assert.equal(validatePortalConfig({ ...valid, apiBaseUrl: 'https://API.example.test:8443/api/v1' }).apiBaseUrl, 'https://api.example.test:8443/api/v1');
  for (const apiBaseUrl of ['', '//evil.test/api/v1', 'http://api.test/api/v1', 'https://u:p@api.test/api/v1', 'https://api.test/api/v1?token=x', 'https://api.test/api/v1#x', 'https://api.test/api/v1/', 'https://api.test/other', 'https://api.test/a/../api/v1', 'https://api.test/%2e/api/v1', 'https://api.test\\api/v1', ' https://api.test/api/v1', 'javascript:alert(1)']) assert.throws(() => validatePortalConfig({ ...valid, apiBaseUrl }));
  for (const value of [null, [], {}, { ...valid, token: 'secret' }, { ...valid, schemaVersion: 2 }]) assert.throws(() => validatePortalConfig(value));
});

test('config request omits credentials, forbids redirects and bypasses caches', async () => {
  let calls = 0;
  assert.deepEqual(await loadPortalConfig(new URL('https://portal.test/app/portal-config.json'), async (url, init) => { calls++; assert.equal(url, 'https://portal.test/app/portal-config.json'); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.mode, 'same-origin'); return response(valid); }), valid);
  assert.equal(calls, 1);
});

test('missing/malformed/oversized/non-JSON config fails before bootstrap', async () => {
  for (const result of [new Response('missing', { status: 404 }), new Response('{}', { headers: { 'content-type': 'text/html' } }), new Response('{bad', { headers: { 'content-type': 'application/json' } }), new Response(' '.repeat(CONFIG_MAX_BYTES + 1), { headers: { 'content-type': 'application/json' } }), response({ ...valid, apiBaseUrl: '//foreign.test/api/v1' })]) {
    let boot = 0, errors = 0, calls = 0;
    assert.equal(await startConnectedPortal({ baseURI: 'https://portal.test/', portalOrigin: 'https://portal.test', fetchFn: async () => { calls++; return result; }, bootstrap: async () => { boot++; }, showError: () => { errors++; } }), false);
    assert.deepEqual({ boot, errors, calls }, { boot: 0, errors: 1, calls: 1 });
  }
});

test('base-tag origin escape is rejected without even fetching configuration', async () => {
  let calls = 0, boot = 0;
  assert.equal(await startConnectedPortal({ baseURI: 'https://foreign.test/', portalOrigin: 'https://portal.test', fetchFn: async () => { calls++; return response(valid); }, bootstrap: async () => { boot++; }, showError: () => {} }), false);
  assert.equal(calls + boot, 0);
});

test('nonloopback HTTP portal is rejected before fetch/bootstrap even with an HTTPS API', async () => {
  for (const apiBaseUrl of ['/api/v1', 'https://api.test/api/v1']) {
    let calls = 0, boot = 0;
    assert.equal(await startConnectedPortal({ baseURI: 'http://portal.test/', portalOrigin: 'http://portal.test', fetchFn: async () => { calls++; return response({ ...valid, apiBaseUrl }); }, bootstrap: async () => { boot++; }, showError: () => {} }), false);
    assert.equal(calls + boot, 0);
  }
});

test('literal loopback HTTP can test the artifact without enabling HTTP deployment hosts', async () => {
  for (const origin of ['http://localhost:4300', 'http://127.0.0.1:4300', 'http://[::1]:4300']) assert.equal(await startConnectedPortal({ baseURI: origin + '/', portalOrigin: origin, fetchFn: async () => response(valid), bootstrap: async () => {}, showError: () => assert.fail() }), true);
});

test('configuration timeout cannot later bootstrap or retry', async () => {
  let resolveFetch, boot = 0, calls = 0, error = 0;
  const result = startConnectedPortal({ baseURI: 'https://portal.test/', portalOrigin: 'https://portal.test', timeoutMs: 5, fetchFn: () => { calls++; return new Promise(resolve => { resolveFetch = resolve; }); }, bootstrap: async () => { boot++; }, showError: () => { error++; } });
  assert.equal(await result, false); resolveFetch(response(valid)); await new Promise(r => setTimeout(r, 10));
  assert.deepEqual({ boot, calls, error }, { boot: 0, calls: 1, error: 1 });
});

test('subpath configuration resolves before bootstrap and API identity is origin-bound', async () => {
  const events = [];
  assert.equal(await startConnectedPortal({ baseURI: 'https://portal.test/admin/', portalOrigin: 'https://portal.test', fetchFn: async url => { events.push(url); return response(valid); }, bootstrap: async (config, identity) => { events.push(identity); assert.deepEqual(config, valid); }, showError: () => assert.fail() }), true);
  assert.deepEqual(events, ['https://portal.test/admin/portal-config.json', 'https://portal.test/api/v1']);
});

test('build wrapper rejects missing or unsafe public setting before compiler execution', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const setting of [undefined, 'https://user:secret@api.test/api/v1']) {
    const env = { ...process.env }; delete env.MILAGROS_API_BASE_URL; if (setting) env.MILAGROS_API_BASE_URL = setting;
    const child = spawnSync(process.execPath, ['scripts/build-connected.mjs'], { cwd: root, env, encoding: 'utf8', windowsHide: true });
    assert.equal(child.status, 1); assert(!child.stdout.includes('Building')); assert(!child.stderr.includes('user:secret'));
  }
});
