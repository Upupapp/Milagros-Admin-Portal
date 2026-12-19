import { Injectable, inject } from '@angular/core';
import type { RoleOffices } from './roles-api';
import { ApiClient, ApiError, type FieldLabels } from './api-client';
import { AdminPermissionsApi, PermissionUserDetail } from './admin-permissions-api';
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
export interface StaffLookup {
  account: PermissionUserDetail | null;
  pages: number;
  complete: boolean;
}
export interface StaffRoleOption {
  key: string;
  title: string;
  office?: string;
  level?: string;
  scope: 'lgu' | 'barangay';
  grant?: Record<string, { subs: string[]; items: Record<string, string[]> }>;
  /** Which emergency contacts the role gives (null: not set on the role). */
  contacts?: { lgu: boolean; office_ids: string[]; barangay_ids: string[] } | null;
  /** Owner, 19 Dec 2026 (option A): whose records the role's people see, per Sakuna section (null: not set). */
  offices?: RoleOffices | null;
}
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
  /** Current existence only. No command receipt, absence proof or automatic POST retry. */
  async lookup(body: CreateStaffBody, signal?: AbortSignal): Promise<StaffLookup> {
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let pages = 1; pages <= 10; pages++) {
      if (cursor) {
        if (seen.has(cursor)) throw new ApiError(503, 'STAFF_LOOKUP_INCOMPLETE', 'Staff lookup cursor repeated');
        seen.add(cursor);
      }
      const page = await this.permissions.users(cursor, signal);
      const matches = page.items.filter(
        (u) =>
          u.email?.trim().toLowerCase() === body.email.trim().toLowerCase() &&
          u.name.trim().toLowerCase() === body.name.trim().toLowerCase(),
      );
      if (matches.length > 1) throw new ApiError(503, 'STAFF_LOOKUP_AMBIGUOUS', 'Staff identity could not be resolved');
      if (matches.length) {
        const account = await this.current(matches[0]!.person_id, signal);
        if (
          account.id !== matches[0]!.id ||
          account.person_id !== matches[0]!.person_id ||
          account.email?.trim().toLowerCase() !== body.email.trim().toLowerCase() ||
          account.name.trim().toLowerCase() !== body.name.trim().toLowerCase()
        )
          throw new ApiError(409, 'TARGET_MISMATCH', 'Current identity changed during lookup');
        return { account, pages, complete: true };
      }
      if (!page.next_cursor) return { account: null, pages, complete: true };
      cursor = page.next_cursor;
    }
    return { account: null, pages: 10, complete: false };
  }
}
