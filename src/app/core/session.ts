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
  /** Single-use refresh token (backend 1.1 `POST /auth/refresh`); each refresh returns a new one. */
  refreshToken?: string | null;
  /** When the refresh token expires (30 days, sliding). */
  refreshExpiresAt?: string | null;
  /**
   * The server session (`session_id` from sign-in), shared by tabs that copied this sessionStorage. Token refresh
   * is coordinated per session id across tabs (see RefreshSync).
   */
  sessionId?: string | null;
}

/** A session id for a stored session that came without one (older saves, or a reply without `session_id`). */
export function newSessionId(): string {
  return 'local-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export const API_SESSION_KEY = 'milagros-admin.api-session.v1';

const past = (iso: string | null | undefined, now: number, early = 0) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t - early <= now;
};

/** The access token has expired (or will within `early` ms). */
export function isExpired(s: StoredSession, now = Date.now(), early = 0): boolean {
  return past(s.expiresAt, now, early);
}

/** Nothing left to continue the session with: the access token expired and there is no usable refresh token. */
function isOver(s: StoredSession, now = Date.now()): boolean {
  return isExpired(s, now) && (!s.refreshToken || past(s.refreshExpiresAt, now));
}

export function loadApiSession(now = Date.now()): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(API_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof s?.token !== 'string' || !s.token) return null;
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const session: StoredSession = {
      token: s.token,
      expiresAt: str(s.expiresAt),
      viewAs: str(s.viewAs),
      refreshToken: str(s.refreshToken),
      refreshExpiresAt: str(s.refreshExpiresAt),
      sessionId: str(s.sessionId),
    };
    // An expired access token is kept while the refresh token can still renew it.
    if (isOver(session, now)) {
      sessionStorage.removeItem(API_SESSION_KEY);
      return null;
    }
    if (!session.sessionId) {
      // Give it one now, so tabs duplicated from here on share it.
      session.sessionId = newSessionId();
      sessionStorage.setItem(API_SESSION_KEY, JSON.stringify(session));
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

/**
 * The staff member signed in on this tab, or whose session ended here without Sign out. The page the sign-in screen was
 * reached from opens only for them: on a shared computer the next person starts on their own first page, not on what the
 * last one was looking at (25 Dec 2026). An id only, for this tab only; Sign out clears it, and the next sign-in replaces it.
 */
const LAST_PERSON_KEY = 'milagros-admin.last-person.v1';
export function lastPerson(): string {
  try {
    return sessionStorage.getItem(LAST_PERSON_KEY) ?? '';
  } catch {
    return '';
  }
}
export function saveLastPerson(id: string | null) {
  try {
    if (id) sessionStorage.setItem(LAST_PERSON_KEY, id);
    else sessionStorage.removeItem(LAST_PERSON_KEY);
  } catch {
    // Blocked storage: a reload forgets the session too.
  }
}
