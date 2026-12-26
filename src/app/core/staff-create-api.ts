import { Injectable, inject } from '@angular/core';
import type { RoleOffices } from './roles-api';
import { ApiClient, ApiError, type FieldLabels } from './api-client';
import { AdminPermissionsApi, PermissionUser, PermissionUserDetail, PermissionUserPage } from './admin-permissions-api';
import { canOpenSub, type Person, type Scope } from './access';

/** apply-role's barangays by their visible name, so a 400 VALIDATION_FAILED on `/barangays` names the Barangays field. */
export const APPLY_ROLE_LABELS: FieldLabels = { '/barangays': 'Barangays' };

/**
 * True when the server refused a body key it does not know (a strict schema: zod `unrecognized_keys`, or ajv
 * `additionalProperties`). Read from `details[].params`, never from the message.
 */
export function refusedUnknownKey(e: unknown, key: string): boolean {
  if (!(e instanceof ApiError) || e.status !== 400 || e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return false;
  return e.details.some((d) => {
    const p = (d as { params?: { keys?: unknown; additionalProperty?: unknown } } | null)?.params;
    return (Array.isArray(p?.keys) && p.keys.includes(key)) || p?.additionalProperty === key;
  });
}

/**
 * The barangays (catalog ids) to send with a role: only for a barangay role, only when some were chosen, and only for
 * someone who may open Permissions, which the server asks for when they are sent (as it does for PUT grants).
 */
export function barangaysWithRole(me: Person, roleScope: 'lgu' | 'barangay' | undefined, ids: Scope): string[] | undefined {
  return roleScope === 'barangay' && Array.isArray(ids) && ids.length && canOpenSub(me, 'access', 'permissions') ? [...ids] : undefined;
}

/**
 * `POST /staff/users/:id/apply-role`. With `barangays` (catalog ids; Milagros-Backend 1f26626, 19 Dec 2026) a barangay
 * role gets them in the same write. A server from before drops the key, so the caller compares the scope it answers
 * (barangay names) and sends the barangays on their own as before; a server that refuses the key is asked again
 * without it. Never pass barangays for a whole-LGU role: that is 400 VALIDATION_FAILED on `/barangays`.
 */
export async function postApplyRole(
  client: ApiClient,
  id: string,
  roleKey: string,
  version: number,
  barangays?: readonly string[],
): Promise<PermissionUserDetail> {
  const path = '/staff/users/' + encodeURIComponent(id) + '/apply-role';
  const body = { role_key: roleKey, expected_version: version };
  if (!barangays?.length) return client.post<PermissionUserDetail>(path, body);
  try {
    return await client.post<PermissionUserDetail>(path, { ...body, barangays: [...barangays] });
  } catch (e) {
    if (!refusedUnknownKey(e, 'barangays')) throw e;
    return client.post<PermissionUserDetail>(path, body);
  }
}

export interface CreateStaffBody {
  name: string;
  email: string;
  role_title: string;
  scope: Scope;
}
export interface StaffRoleOption {
  key: string;
  title: string;
  office?: string;
  level?: string;
  /** What the role is for, in a sentence, when whoever set it wrote one. */
  note?: string | null;
  scope: 'lgu' | 'barangay';
  grant?: Record<string, { subs: string[]; items: Record<string, string[]> }>;
  /** Which emergency contacts the role gives (null: not set on the role). */
  contacts?: { lgu: boolean; office_ids: string[]; barangay_ids: string[] } | null;
  /** Owner, 19 Dec 2026 (option A): whose records the role's people see, per Sakuna section (null: not set). */
  offices?: RoleOffices | null;
}

/** The server's own rule for an email (zod `z.email()`), so a wrong one is said at its field before anything is sent. */
const EMAIL = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** What is wrong with an email, in words; '' when the server takes it, or nothing is typed yet. */
export function emailProblem(email: string): string {
  if (!email || EMAIL.test(email)) return '';
  if (/\s/.test(email)) return "An email can't have a space.";
  const odd = /[^\x21-\x7e]/.exec(email)?.[0];
  if (odd) return `An email can't have “${odd}”.`;
  if (email.includes('..')) return "An email can't have two dots together.";
  return 'It needs a name, @ and a domain, like name@milagros.gov.ph.';
}

/** A name as it is saved: no space before or after it, and one space between its words. */
export const plainName = (name: string) => name.trim().replace(/\s+/g, ' ');
/** The same name for the server too: it tells no capitals apart (access/admin.ts `assertNameFree`). */
export const sameName = (a: string, b: string) => plainName(a).toLowerCase() === plainName(b).toLowerCase();
export const sameEmail = (a: string | null | undefined, b: string) =>
  !!a && !!b.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Staff read at once, and how often: ten thousand accounts, far more than one town has. */
const PAGE = 500,
  MAX_PAGES = 20;

@Injectable({ providedIn: 'root' })
export class StaffCreateApi {
  private readonly client = inject(ApiClient);
  private readonly permissions = inject(AdminPermissionsApi);
  catalog(signal?: AbortSignal) {
    return this.permissions.catalog(signal);
  }
  create(body: CreateStaffBody) {
    return this.client.post<PermissionUserDetail>('/staff/users', body);
  }
  current(personId: string, signal?: AbortSignal) {
    return this.permissions.user(personId, signal);
  }
  /** The roles to choose from (owner, 18 Dec 2026: a new account gets a role, and the role gives what it can do). */
  roles(signal?: AbortSignal) {
    return this.client.get<{ items: StaffRoleOption[] }>('/staff/roles', { signal });
  }
  /** Gives the account its role (replaces its access with the role's), and a barangay role its barangays when given. */
  applyRole(id: string, roleKey: string, version: number, barangays?: readonly string[]) {
    return postApplyRole(this.client, id, roleKey, version, barangays);
  }
  /** Sets the barangays chosen on the form after the role (which sets its own) is given: `PUT /staff/users/:id/grants`. */
  setScope(id: string, scope: PermissionUserDetail['scope'], tabs: PermissionUserDetail['person']['tabs'], version: number) {
    return this.permissions.save(id, { scope, tabs, expected_version: version });
  }
  /**
   * Everyone with a staff account, without what they can do: enough to say who already has a name or an email, and
   * whether an account whose answer never came is there. The whole list or an error, never a part of it.
   */
  async everyone(signal?: AbortSignal): Promise<PermissionUser[]> {
    const out: PermissionUser[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.get<PermissionUserPage>('/staff/users', { query: { limit: PAGE, cursor }, signal });
      out.push(...page.items);
      if (!page.next_cursor) return out;
      cursor = page.next_cursor;
    }
    throw new ApiError(409, 'STAFF_LIST_LIMIT', 'Too many staff accounts to look through');
  }
  /**
   * Whether this server makes sign-ins for new staff (`GET /auth/methods`). A newer server says so itself
   * (`staff_accounts`). Today's is told by who signs people in: with Firebase, or with no sign-in set up, it refuses
   * every new account (501 NOT_SUPPORTED). Null: it didn't say, so its answer to Create decides.
   */
  async makesSignIns(signal?: AbortSignal): Promise<boolean | null> {
    const m = await this.client
      .get<{ provider?: string; staff_accounts?: boolean } | undefined>('/auth/methods', { anonymous: true, signal })
      .catch(() => undefined);
    if (typeof m?.staff_accounts === 'boolean') return m.staff_accounts;
    if (m?.provider === 'mock') return true;
    return m?.provider === 'firebase' || m?.provider === 'none' ? false : null;
  }
}
