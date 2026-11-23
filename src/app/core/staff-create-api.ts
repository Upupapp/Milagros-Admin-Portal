import { Injectable, inject } from '@angular/core';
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
