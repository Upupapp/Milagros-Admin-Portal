/**
 * The signed-in staff session in API mode: the Bearer token, when it expires, and who the Super Admin is
 * viewing the portal as. Kept in sessionStorage, so it lasts for this browser tab (a reload keeps you signed
 * in; closing the tab signs you out), the same lifetime the demo sign-in had. Never in localStorage.
 */
export interface StoredSession {
  token: string;
  /** ISO time from the sign-in reply. */
  expiresAt: string | null;
  /** Person id the Super Admin is viewing as, or null. */
  viewAs: string | null;
}

export const API_SESSION_KEY = 'milagros-admin.api-session.v1';

export function isExpired(s: StoredSession, now = Date.now()): boolean {
  if (!s.expiresAt) return false;
  const t = Date.parse(s.expiresAt);
  return Number.isFinite(t) && t <= now;
}

export function loadApiSession(now = Date.now()): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(API_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof s?.token !== 'string' || !s.token) return null;
    const session: StoredSession = { token: s.token, expiresAt: typeof s.expiresAt === 'string' ? s.expiresAt : null, viewAs: typeof s.viewAs === 'string' ? s.viewAs : null };
    if (isExpired(session, now)) {
      sessionStorage.removeItem(API_SESSION_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function saveApiSession(s: StoredSession | null) {
  try {
    if (s) sessionStorage.setItem(API_SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(API_SESSION_KEY);
  } catch {
    // Blocked storage only means signing in again after a reload.
  }
}
