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
let connectedSessionIdentity: string | null = null;

/** Called before Angular construction by the validated connected entry only. */
export function apiSessionKeyForScope(identity: string): string {
  const url = new URL(identity);
  if (!identity || url.href !== identity || url.pathname !== '/api/v1' ||
      url.username || url.password || url.search || url.hash ||
      !['http:', 'https:'].includes(url.protocol)) throw Error('Invalid connected session identity');
  return API_SESSION_KEY + ':connected:' + encodeURIComponent(identity);
}

export function configureConnectedSessionScope(identity: string): void {
  apiSessionKeyForScope(identity);
  if (connectedSessionIdentity !== null && connectedSessionIdentity !== identity)
    throw Error('Connected session scope cannot change in this document');
  connectedSessionIdentity = identity;
}

const sessionKey = () => connectedSessionIdentity === null
  ? API_SESSION_KEY : apiSessionKeyForScope(connectedSessionIdentity);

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
export function isOver(s: StoredSession, now = Date.now()): boolean {
  return isExpired(s, now) && (!s.refreshToken || past(s.refreshExpiresAt, now));
}

export function loadApiSession(now = Date.now()): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(sessionKey());
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof s?.token !== 'string' || !s.token) return null;
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const session: StoredSession = { token: s.token, expiresAt: str(s.expiresAt), viewAs: str(s.viewAs), refreshToken: str(s.refreshToken), refreshExpiresAt: str(s.refreshExpiresAt), sessionId: str(s.sessionId) };
    // An expired access token is kept while the refresh token can still renew it.
    if (isOver(session, now)) {
      sessionStorage.removeItem(sessionKey());
      return null;
    }
    if (!session.sessionId) {
      // Give it one now, so tabs duplicated from here on share it.
      session.sessionId = newSessionId();
      sessionStorage.setItem(sessionKey(), JSON.stringify(session));
    }
    return session;
  } catch {
    return null;
  }
}

export function saveApiSession(s: StoredSession | null) {
  try {
    if (s) sessionStorage.setItem(sessionKey(), JSON.stringify(s));
    else sessionStorage.removeItem(sessionKey());
  } catch {
    // Blocked storage only means signing in again after a reload.
  }
}
