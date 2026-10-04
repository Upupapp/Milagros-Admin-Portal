import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError } from './api-client';

/**
 * A4 content from the backend (API mode): Balita posts and events, app content (banners, pop-up posters, welcome
 * screens), Sakuna (incidents, hotlines, evacuation centres, advisories) and Resident IDs.
 *
 * Only an incident move takes a `version` on the server. Every other write here has no version guard, so the
 * portal re-reads the record just before writing and stops with {@link StaleError} when it changed since the
 * person opened it (check-then-write: it narrows the window but is not atomic; a backend need).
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

@Injectable({ providedIn: 'root' })
export class ContentApi {
  private readonly api = inject(ApiClient);

  list(path: string, query: Query = {}): Promise<ContentList> {
    return this.api.get<ContentList>(path, { query });
  }
  one(path: string, id: string): Promise<ContentItem> {
    return this.api.get<ContentItem>(path + '/' + encodeURIComponent(id));
  }
  create(path: string, body: unknown): Promise<ContentItem> {
    return this.api.post<ContentItem>(path, body);
  }
  patch(path: string, id: string, body: unknown): Promise<ContentItem> {
    return this.api.patch<ContentItem>(path + '/' + encodeURIComponent(id), body);
  }
  act(path: string, id: string, verb: string, body: unknown = {}): Promise<ContentItem> {
    return this.api.post<ContentItem>(path + '/' + encodeURIComponent(id) + '/' + verb, body);
  }
  remove(path: string, id: string): Promise<unknown> {
    return this.api.delete(path + '/' + encodeURIComponent(id));
  }

  /** The server's current copy: its own GET where there is one, else from the list. Null when it is gone. */
  async fresh(path: string, id: string, hasOne: boolean): Promise<ContentItem | null> {
    if (hasOne) {
      try {
        return await this.one(path, id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    }
    return (await this.list(path)).items.find((x) => x.id === id) ?? null;
  }

  /** Re-reads the record and runs `write` only when it is still the revision the person saw. */
  async guarded<T>(path: string, seen: ContentItem, hasOne: boolean, write: () => Promise<T>): Promise<T> {
    const now = await this.fresh(path, seen.id, hasOne);
    if (!now || stamp(now) !== stamp(seen)) throw new StaleError(now, changedFields(seen, now));
    return write();
  }
}
