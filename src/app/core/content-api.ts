import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';

/**
 * A4 content from the backend (API mode): Balita posts and events, app content (banners, pop-up posters, welcome
 * screens), Sakuna (incidents, hotlines, evacuation centres, advisories) and Resident IDs.
 *
 * Backend 1.1.3 guards every write with the version read: `expected_version` in the body where there is one (PATCH,
 * reissue, suspend), in the query for bodiless verbs and DELETE; incident moves send `version` in their body. A 409
 * (VERSION_CONFLICT, or STALE) means someone else got there first: {@link ContentApi.guarded} fetches the record again
 * through its single GET and throws {@link StaleError} with what changed, for the yellow warning and Updated tags.
 */
export interface ContentItem {
  id: string;
  version?: number;
  updated_at?: string;
  status?: string;
  [key: string]: unknown;
}

export interface ContentList {
  items: ContentItem[];
  counts?: Record<string, number>;
  /** v1.1.3 paging (`limit` + `cursor`). */
  next_cursor?: string | null;
}

type Query = Record<string, string | number | boolean | null | undefined>;

/** The record changed on the server since it was opened. `fresh` is the server's copy (null: it is gone). */
export class StaleError extends Error {
  constructor(
    readonly fresh: ContentItem | null,
    readonly changed: Set<string>,
  ) {
    super(fresh ? 'STALE' : 'GONE');
  }
}

/** What identifies a revision: the version, or the last update time where there is no version. */
export function stamp(x: ContentItem | null | undefined): string | null {
  if (!x) return null;
  if (typeof x.version === 'number') return 'v' + x.version;
  return typeof x.updated_at === 'string' ? x.updated_at : null;
}

const SKIP = new Set(['version', 'updated_at', 'edited_at', 'edited_by', 'history', 'interested', 'has_unpublished']);

/**
 * Field names whose value differs between two copies. App content keeps the text in `live` and `draft`: those
 * fields are compared on what the editor shows (draft, else live), under the plain field name.
 */
export function changedFields(before: ContentItem | null, after: ContentItem | null): Set<string> {
  const out = new Set<string>();
  if (!before || !after) return out;
  const flat = (x: ContentItem) => {
    const o: Record<string, unknown> = { ...x };
    const shown = (x['draft'] ?? x['live']) as Record<string, unknown> | null | undefined;
    if (shown && typeof shown === 'object') for (const [k, v] of Object.entries(shown)) o[k] = v;
    delete o['draft'];
    delete o['live'];
    return o;
  };
  const a = flat(before);
  const b = flat(after);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP.has(k)) continue;
    if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) out.add(k);
  }
  return out;
}

/** 409 for a version mismatch: VERSION_CONFLICT (v1.1.3 content), or STALE (incident moves, program windows until v1.1.4). */
export function isVersionConflict(e: unknown): boolean {
  return e instanceof ApiError && e.status === 409 && (e.code === 'VERSION_CONFLICT' || e.code === 'STALE');
}

export interface GuardOpts {
  /** Has a single GET (`path/:id`); kept for callers, the conflict reload uses it unless `listOnly`. */
  hasOne?: boolean;
  /** Rows are identified by this field instead of `id`. */
  idKey?: string;
  /** No single GET: a conflict reload reads the list. */
  listOnly?: boolean;
}

function withVersion(body: Record<string, unknown>, v: number | undefined): Record<string, unknown> {
  return v === undefined ? body : { ...body, expected_version: v };
}

@Injectable({ providedIn: 'root' })
export class ContentApi {
  private readonly api = inject(ApiClient);

  list(path: string, query: Query = {}): Promise<ContentList> {
    return this.api.get<ContentList>(path, { query });
  }
  /** A read-only helper endpoint (e.g. `/staff/advisories/audience-count`). */
  read<T>(path: string, query: Query = {}): Promise<T> {
    return this.api.get<T>(path, { query });
  }
  /** A call of its own, outside the create/patch/act shapes (the LGU's comments on a post). */
  send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, query?: Query): Promise<T> {
    return this.api.request<T>(method, path, { body, query });
  }
  one(path: string, id: string): Promise<ContentItem> {
    return this.api.get<ContentItem>(path + '/' + encodeURIComponent(id));
  }
  create(path: string, body: unknown): Promise<ContentItem> {
    return this.api.post<ContentItem>(path, body);
  }
  /** `expectedVersion` goes in the body. */
  patch(path: string, id: string, body: Record<string, unknown>, expectedVersion?: number): Promise<ContentItem> {
    return this.api.patch<ContentItem>(path + '/' + encodeURIComponent(id), withVersion(body, expectedVersion));
  }
  /** A verb with a body carries `expectedVersion` in it; a bodiless one in the query. */
  act(
    path: string,
    id: string,
    verb: string,
    body?: Record<string, unknown>,
    expectedVersion?: number,
    dispatchGuard?: () => boolean,
  ): Promise<ContentItem> {
    const url = path + '/' + encodeURIComponent(id) + '/' + verb;
    const supportReply = path === '/staff/problem-reports' && verb === 'reply';
    if (body)
      return this.api.post<ContentItem>(
        url,
        withVersion(body, expectedVersion),
        supportReply ? { retryUnauthorized: false, dispatchGuard } : {},
      );
    return this.api.post<ContentItem>(
      url,
      {},
      {
        ...(expectedVersion !== undefined ? { query: { expected_version: expectedVersion } } : {}),
        ...(supportReply ? { retryUnauthorized: false, dispatchGuard } : {}),
      },
    );
  }
  remove(path: string, id: string, expectedVersion?: number): Promise<unknown> {
    return this.api.delete(
      path + '/' + encodeURIComponent(id),
      expectedVersion !== undefined ? { query: { expected_version: expectedVersion } } : {},
    );
  }

  /** The server's current copy through its single GET (v1.1.3). Null when it is gone. */
  async fresh(path: string, id: string): Promise<ContentItem | null> {
    try {
      return await this.one(path, id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /**
   * Runs a version-guarded write. On a 409 conflict (VERSION_CONFLICT or STALE) or a 404 the record is read again and
   * {@link StaleError} says what changed (or that it is gone).
   */
  async guarded<T>(path: string, seen: ContentItem, write: () => Promise<T>, opts: GuardOpts = {}): Promise<T> {
    // v1.1.5: every guarded list takes expected_version, so nothing is read before the write; only a 409/404 reloads.
    const again = () => (opts.listOnly ? this.fromList(path, seen.id, opts) : this.fresh(path, seen.id));
    try {
      return await write();
    } catch (e) {
      if (!(e instanceof ApiError) || !(isVersionConflict(e) || e.status === 404)) throw e;
      const now = await again();
      throw new StaleError(now, changedFields(seen, now));
    }
  }

  /** The server's copy from the list, for lists without a single GET. */
  private async fromList(path: string, id: string, opts: GuardOpts): Promise<ContentItem | null> {
    const k = opts.idKey;
    const hit = (await this.list(path)).items.find((x) => String(k ? x[k] : x.id) === id);
    return hit ? (k ? { ...hit, id } : hit) : null;
  }
}
