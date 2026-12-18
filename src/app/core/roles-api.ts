import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { TabGrant } from './access';

/**
 * Which emergency contacts people given a role see (owner, 18 Dec 2026: everything a role gives is set on the role).
 * lgu: every contact; otherwise the offices, in the barangays (none: every barangay; a barangay role keeps each
 * person's own). Null when the role does not set it.
 */
export interface RoleContacts {
  lgu: boolean;
  office_ids: string[];
  barangay_ids: string[];
}

/** A role as `GET /staff/roles` gives it. */
/**
 * Owner, 19 Dec 2026 (option A): whose records a role's people see in each Sakuna section. own: the role's office;
 * all: every office; list: the offices listed; none: no office. Absent for a section: not set on the role.
 */
export type RoleOfficeMode = 'own' | 'all' | 'list' | 'none';
export type RoleOfficeKey = 'command' | 'alert' | 'damage' | 'report' | 'evacuation' | 'relief';
export type RoleOffices = Partial<Record<RoleOfficeKey, { mode: RoleOfficeMode; office_ids: string[] }>>;
export interface RoleRecord {
  /** Owner, 19 Dec 2026: when a built-in role was deleted (only in the removed list). */
  deleted_at?: string | null;
  key: string;
  title: string;
  office: string;
  group: string;
  level: 'Head' | 'Staff' | 'Elected';
  basis: string;
  listed: boolean;
  scope: 'lgu' | 'barangay';
  note: string | null;
  grant: Record<string, TabGrant>;
  holders: string[];
  version?: number;
  built_in?: boolean;
  customized_at?: string | null;
  contacts?: RoleContacts | null;
  offices?: RoleOffices | null;
}

/** The fields a role's Details step and tab edit. */
export interface RoleDetailsValue {
  title: string;
  office: string;
  group: string;
  level: 'Head' | 'Staff' | 'Elected';
  scope: 'lgu' | 'barangay';
  basis: string;
  note: string;
}

export const emptyDetails = (): RoleDetailsValue => ({
  title: '',
  office: '',
  group: '',
  level: 'Staff',
  scope: 'lgu',
  basis: '',
  note: '',
});
export const detailsOf = (r: RoleRecord): RoleDetailsValue => ({
  title: r.title ?? '',
  office: r.office ?? '',
  group: r.group ?? '',
  level: r.level ?? 'Staff',
  scope: r.scope ?? 'lgu',
  basis: r.basis ?? '',
  note: r.note ?? '',
});

/** Roles: `/staff/roles`. Talks to the backend only through the API client (CLAUDE.md). */
@Injectable({ providedIn: 'root' })
export class RolesApi {
  private readonly client = inject(ApiClient);
  list(signal?: AbortSignal) {
    return this.client.get<{ items: RoleRecord[] }>('/staff/roles', { signal });
  }
  /** Owner, 19 Dec 2026: the built-in roles that were deleted, to put one back. */
  removed(signal?: AbortSignal) {
    return this.client.get<{ items: RoleRecord[] }>('/staff/roles', { query: { removed: 'true' }, signal });
  }
  restore(key: string) {
    return this.client.post<RoleRecord>('/staff/roles/' + encodeURIComponent(key) + '/restore', {});
  }
  get(key: string, signal?: AbortSignal) {
    return this.client.get<RoleRecord>('/staff/roles/' + encodeURIComponent(key), { signal });
  }
  create(
    body: Omit<RoleDetailsValue, 'note'> & {
      note: string | null;
      grant: Record<string, TabGrant>;
      contacts: RoleContacts | null;
      offices?: RoleOffices | null;
    },
  ) {
    return this.client.post<RoleRecord>('/staff/roles', body);
  }
  update(
    key: string,
    body: Partial<Omit<RoleDetailsValue, 'note'>> & {
      note?: string | null;
      grant?: Record<string, TabGrant>;
      contacts?: RoleContacts | null;
      offices?: RoleOffices | null;
      expected_version?: number;
    },
  ) {
    return this.client.patch<RoleRecord>('/staff/roles/' + encodeURIComponent(key), body);
  }
  remove(key: string, version?: number) {
    return this.client.delete<void>('/staff/roles/' + encodeURIComponent(key), version ? { query: { expected_version: version } } : {});
  }
}
