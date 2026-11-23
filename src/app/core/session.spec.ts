import { API_SESSION_KEY, isExpired, loadApiSession, saveApiSession } from './session';

describe('the API session', () => {
  afterEach(() => sessionStorage.clear());

  it('is kept in sessionStorage, never localStorage', () => {
    saveApiSession({ token: 't', expiresAt: '2099-01-01T00:00:00.000Z', viewAs: null });
    expect(sessionStorage.getItem(API_SESSION_KEY)).toContain('"token":"t"');
    expect(Object.keys(localStorage).some((k) => localStorage.getItem(k)?.includes('"token"'))).toBe(false);
    expect(loadApiSession()).toEqual({
      token: 't',
      expiresAt: '2099-01-01T00:00:00.000Z',
      viewAs: null,
      refreshToken: null,
      refreshExpiresAt: null,
      sessionId: expect.stringMatching(/^local-/),
    });
    saveApiSession(null);
    expect(loadApiSession()).toBeNull();
  });

  it('drops an expired or malformed session', () => {
    saveApiSession({ token: 't', expiresAt: '2020-01-01T00:00:00.000Z', viewAs: null });
    expect(loadApiSession()).toBeNull();
    expect(sessionStorage.getItem(API_SESSION_KEY)).toBeNull();
    sessionStorage.setItem(API_SESSION_KEY, '{"nope":1}');
    expect(loadApiSession()).toBeNull();
    sessionStorage.setItem(API_SESSION_KEY, 'not json');
    expect(loadApiSession()).toBeNull();
  });

  it('treats a missing expiry as not expired', () => {
    expect(isExpired({ token: 't', expiresAt: null, viewAs: null })).toBe(false);
    expect(isExpired({ token: 't', expiresAt: '2026-10-04T00:00:00Z', viewAs: null }, Date.parse('2026-10-05T00:00:00Z'))).toBe(true);
  });
});
