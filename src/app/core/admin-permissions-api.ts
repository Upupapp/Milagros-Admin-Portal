import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';
import type { Person, Scope, TabGrant } from './access';

/** Proposed additive catalogue; normal grants replacement uses the existing backend contract. */
export interface PermissionCatalogTab {
  key: string;
  label: string;
  cluster: string;
  lgu_only: boolean;
  subs: { slug: string; label: string }[];
  actions: string[];
  item_groups: { group: string; items: string[] }[];
  /**
   * The name an item has now, where it isn't the one its access is kept under: a program made here that was renamed, or
   * one that is archived ("… (archived)"). Older servers send only a few names of their own here.
   */
  item_labels?: Record<string, string>;
}
export interface PermissionCatalog {
  schema_version: 1;
  server_time: string;
  capabilities: { grant: boolean; revoke: boolean };
  tabs: PermissionCatalogTab[];
  barangays: { id: string; name: string }[];
}
export interface PermissionUser {
  id: string;
  person_id: string;
  name: string;
  email: string | null;
  role: string;
  role_key: string | null;
  super_admin: boolean;
  scope: Scope;
  tab_count: number;
  disabled_at: string | null;
  /** When they were last in the portal, for whoever may change accounts; null: not since this is kept. Absent: an older server. */
  last_in_at?: string | null;
  demo: boolean;
  version: number;
  person?: Person;
}
export interface PermissionUserDetail extends PermissionUser {
  person: Person;
}
export interface PermissionUserPage {
  items: PermissionUser[];
  next_cursor: string | null;
}
export interface SavePermissionGrants {
  scope: Scope;
  tabs: Record<string, TabGrant>;
  /** Staff profile revision, always explicit; not the authentication token version. */
  expected_version: number;
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(string);
const unavailable = () => new ApiError(503, 'PERMISSION_CATALOG_UNAVAILABLE', 'The current permission catalog is unavailable');

/** Unknown/missing catalogue versions cannot fall back to an unrelated static action list. */
function validPermissionCatalog(value: unknown): value is PermissionCatalog {
  if (
    !object(value) ||
    value['schema_version'] !== 1 ||
    !string(value['server_time']) ||
    !Number.isFinite(Date.parse(value['server_time'])) ||
    !object(value['capabilities']) ||
    typeof value['capabilities']['grant'] !== 'boolean' ||
    typeof value['capabilities']['revoke'] !== 'boolean' ||
    !Array.isArray(value['tabs']) ||
    !Array.isArray(value['barangays'])
  )
    return false;
  if (!value['barangays'].every((b) => object(b) && string(b['id']) && string(b['name']))) return false;
  if (
    !value['tabs'].every(
      (t) =>
        object(t) &&
        string(t['key']) &&
        string(t['label']) &&
        string(t['cluster']) &&
        typeof t['lgu_only'] === 'boolean' &&
        strings(t['actions']) &&
        Array.isArray(t['subs']) &&
        t['subs'].every((s) => object(s) && string(s['slug']) && string(s['label'])) &&
        Array.isArray(t['item_groups']) &&
        t['item_groups'].every((g) => object(g) && typeof g['group'] === 'string' && strings(g['items'])),
    )
  )
    return false;
  return (
    new Set(value['tabs'].map((t) => t['key'])).size === value['tabs'].length &&
    new Set(value['barangays'].map((b) => b['id'])).size === value['barangays'].length
  );
}

@Injectable({ providedIn: 'root' })
export class AdminPermissionsApi {
  private readonly client = inject(ApiClient);
  async catalog(signal?: AbortSignal): Promise<PermissionCatalog> {
    let value: unknown;
    try {
      value = await this.client.get<unknown>('/staff/access/catalog', { signal });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw unavailable();
      throw error;
    }
    if (!validPermissionCatalog(value)) throw unavailable();
    return value;
  }
  users(cursor?: string, signal?: AbortSignal): Promise<PermissionUserPage> {
    return this.client.get('/staff/users', { query: { include: 'access', limit: 50, cursor }, signal });
  }
  user(id: string, signal?: AbortSignal): Promise<PermissionUserDetail> {
    return this.client.get('/staff/users/' + encodeURIComponent(id), { signal });
  }
  save(id: string, body: SavePermissionGrants, signal?: AbortSignal): Promise<PermissionUserDetail> {
    if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1)
      return Promise.reject(new ApiError(400, 'VALIDATION_FAILED', 'A current staff profile revision is required'));
    return this.client.put('/staff/users/' + encodeURIComponent(id) + '/grants', body, { signal });
  }
}
