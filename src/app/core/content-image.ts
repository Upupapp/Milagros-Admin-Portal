import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { ContentItem } from './content-api';

/**
 * Pictures on app content (home banners, tab pop-up posters, welcome screens): the one place that knows where the
 * picture sits on a record, so the field can be rewired in one spot when backend v1.1.3 settles its name and shape.
 *
 * Today (backend 1.1.1) each copy (`live`, `draft`) carries `photo_file_id`: an upload made with
 * `POST /files` (purpose `banner` or `poster`, JPG/PNG/WebP up to 10 MB, scaled down to 1200 px on the long edge),
 * shown through a short-lived signed URL (`GET /files/:id/url`).
 */
export const IMAGE_FIELD = 'photo_file_id';

export type ImageCopy = 'live' | 'draft';

export interface ImageSpec {
  /** CSS aspect-ratio. */
  ratio: string;
  /** Upload purpose on the server. */
  purpose: 'banner' | 'poster';
  /** Size and shape advice shown in the editor. */
  guidance: string;
  /** Width / height the picture should have, for the "looks off" hint. */
  shape: number;
  /** How the app shows it, for the shape warning ("a wide 16:9 picture"). */
  shapeName: string;
}

/** The picture id on one copy of a record; the pending picture falls back to the live one when the draft keeps it. */
export function imageOf(x: ContentItem | null | undefined, copy: ImageCopy = 'draft'): string | null {
  if (!x) return null;
  const live = x['live'] as Record<string, unknown> | null | undefined;
  const draft = x['draft'] as Record<string, unknown> | null | undefined;
  const pick = (c: Record<string, unknown> | null | undefined) => readImage(c?.[IMAGE_FIELD]);
  return copy === 'live' ? pick(live) : draft ? pick(draft) : pick(live);
}

/**
 * Reads whatever shape the field turns out to have: a file id string, a ready URL, or an object such as
 * `{ id }`, `{ file_id }` or `{ url }`. A URL (http(s) or root-relative) is shown as is; anything else is a file id.
 */
export function readImage(v: unknown): string | null {
  if (typeof v === 'string') return v || null;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of ['url', 'file_id', 'id']) if (typeof o[k] === 'string' && o[k]) return o[k] as string;
  }
  return null;
}

/** A value from `imageOf` that is already a URL rather than a file id. */
export const isImageUrl = (v: string) => /^(https?:)?\/\//.test(v) || v.startsWith('/');

/** The draft picture differs from the live one (an unpublished picture change). */
export function pictureChanged(x: ContentItem | null | undefined): boolean {
  return !!x?.['draft'] && !!x?.['live'] && imageOf(x, 'draft') !== imageOf(x, 'live');
}

/** Puts a picture id into a write body. */
export function withImage(body: Record<string, unknown>, fileId: string | null | undefined): Record<string, unknown> {
  return fileId === undefined ? body : { ...body, [IMAGE_FIELD]: fileId };
}

export interface Upload {
  id: string;
  width?: number;
  height?: number;
  size: number;
}

@Injectable({ providedIn: 'root' })
export class ContentImages {
  private readonly api = inject(ApiClient);
  private readonly urls = new Map<string, { url: string; until: number }>();

  /** A URL the browser can show, cached until shortly before it expires. */
  async url(fileId: string): Promise<string> {
    if (isImageUrl(fileId)) return fileId;
    const hit = this.urls.get(fileId);
    if (hit && hit.until > Date.now()) return hit.url;
    const r = await this.api.get<{ url: string; path: string; expires_at: string }>('/files/' + encodeURIComponent(fileId) + '/url');
    // Same origin as the API calls (the portal may reach the API through a proxy).
    const apiBase = new URL(this.api.url('/'), typeof location !== 'undefined' ? location.href : 'http://localhost/');
    const url = r.path ? new URL(r.path, apiBase.origin).toString() : r.url;
    this.urls.set(fileId, { url, until: Date.parse(r.expires_at) - 30_000 || Date.now() + 60_000 });
    return url;
  }

  upload(file: File, purpose: string): Promise<Upload> {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', file);
    return this.api.post<Upload>('/files', form);
  }
}
