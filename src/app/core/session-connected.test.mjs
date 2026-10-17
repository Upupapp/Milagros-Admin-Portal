import { test } from 'node:test';
import assert from 'node:assert/strict';
let moduleId = 0;
const fresh = () => import(new URL('./session.ts?test=' + (++moduleId), import.meta.url));
const a = 'https://a.example/api/v1', b = 'https://b.example/api/v1';
const session = { token: 'A_ACCESS', refreshToken: 'A_REFRESH', sessionId: 'sid', expiresAt: '2099-01-01T00:00:00Z', viewAs: null };
function storage() {
  const values = new Map(), reads = [];
  globalThis.sessionStorage = { getItem(k) { reads.push(k); return values.get(k) ?? null; }, setItem(k,v) { values.set(k,v); }, removeItem(k) { values.delete(k); } };
  return { values, reads };
}
test('connected scope never reads, adopts or deletes legacy or another backend tokens', async () => {
  const s = storage(), m = await fresh(), legacy = JSON.stringify(session);
  s.values.set(m.API_SESSION_KEY, legacy); s.values.set(m.apiSessionKeyForScope(b), legacy);
  m.configureConnectedSessionScope(a); assert.equal(m.loadApiSession(), null);
  assert.deepEqual(s.reads, [m.apiSessionKeyForScope(a)]);
  m.saveApiSession(session); assert.equal(m.loadApiSession().token, 'A_ACCESS'); m.saveApiSession(null);
  assert.equal(s.values.get(m.API_SESSION_KEY), legacy); assert.equal(s.values.get(m.apiSessionKeyForScope(b)), legacy);
});
test('same-backend document reload retains scoped session; different backend cannot adopt it', async () => {
  const s = storage(); let m = await fresh();
  m.configureConnectedSessionScope(a); m.saveApiSession(session);
  m = await fresh(); m.configureConnectedSessionScope(a); assert.equal(m.loadApiSession().refreshToken, 'A_REFRESH');
  m = await fresh(); m.configureConnectedSessionScope(b); assert.equal(m.loadApiSession(), null);
  assert(s.values.get(m.apiSessionKeyForScope(a)).includes('A_ACCESS'));
});
test('same scope is idempotent; changing scope or noncanonical API identity is rejected', async () => {
  storage(); const m = await fresh(); m.configureConnectedSessionScope(a); m.configureConnectedSessionScope(a);
  assert.throws(() => m.configureConnectedSessionScope(b));
  for (const value of ['https://a.example/api/v1/', 'https://a.example/api/v1?x', 'https://user@a.example/api/v1', '/api/v1'])
    assert.throws(() => m.apiSessionKeyForScope(value));
});
test('unconfigured default/API session behavior retains its existing key', async () => {
  const s = storage(), m = await fresh(); m.saveApiSession(session);
  assert.equal(m.loadApiSession().token, 'A_ACCESS'); assert.equal(s.values.size, 1); assert(s.values.has(m.API_SESSION_KEY));
});
