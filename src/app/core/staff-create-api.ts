import { Injectable, inject } from '@angular/core';
import type { RoleOffices } from './roles-api';
import { ApiClient, ApiError } from './api-client';
import { AdminPermissionsApi, PermissionUserDetail } from './admin-permissions-api';
import type { Scope } from './access';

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
  /** Gives the new account its role (replaces its empty access with the role's). */
  applyRole(id: string, roleKey: string, version: number) {
    return this.client.post<PermissionUserDetail>('/staff/users/' + encodeURIComponent(id) + '/apply-role', {
      role_key: roleKey,
      expected_version: version,
    });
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
