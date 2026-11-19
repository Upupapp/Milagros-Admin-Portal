import { Injectable, inject } from '@angular/core';
import { ApiClient } from './api-client';
import type { ContentItem } from './content-api';

/**
 * Pictures on app content (home banners, tab pop-up posters, welcome screens): the one place that knows where the
 * picture sits on a record, so the field can be rewired in one spot when backend v1.1.3 settles its name and shape.
 *
 * Backend 1.1.3: each copy (`live`, `draft`) carries `photo_file_id` (written on create/edit), and the staff reply adds
 * `photo: { live, draft }`, each `{ file_id, url, expires_at }`. A Live item's live picture has its public path
 * (`expires_at: null`); a draft or hidden picture has a short-lived signed URL, so the item is fetched again when it
 * expires. Uploads: `POST /files`, purpose `banner`, `poster` or `welcome_screen` (JPG/PNG/WebP up to 10 MB, scaled
 * down to 1200 px on the long edge). Records without `photo` (older servers) fall back to `GET /files/:id/url`.
 */
export const IMAGE_FIELD = 'photo_file_id';

export type ImageCopy = 'live' | 'draft';

export interface ImageSpec {
  /** CSS aspect-ratio. */
  ratio: string;
  /** Upload purpose on the server (v1.1.3 adds `welcome_screen`; event pictures are Balita media, `post_media`). */
  purpose: 'banner' | 'poster' | 'welcome_screen' | 'post_media';
  /**
   * Where the picture's file id sits on the record and in the write body. App content keeps it on each copy as
   * `photo_file_id` (the default); an event has one flat `image_file_id` and no live or draft copies.
   */
  field?: string;
  /** Size and shape advice shown in the editor. */
  guidance: string;
  /** Width / height the picture should have, for the "looks off" hint. */
  shape: number;
  /** How the app shows it, for the shape warning ("a wide 16:9 picture"). */
  shapeName: string;
  /** The ratio as the server writes it in IMAGE_ASPECT_RATIO (`16:9`). */
  ratioLabel?: string;
}

/** The server accepts ±3% of the ratio (v1.1.4 IMAGE_ASPECT_TOLERANCE); the portal crops anything past 1%. */
export const CROP_TOLERANCE = 0.01;

/** The centred part of a w × h picture that has the target shape (width / height), or null when it already fits. */
export function cropBox(w: number, h: number, shape: number, tolerance = CROP_TOLERANCE): { x: number; y: number; w: number; h: number } | null {
  if (!(w > 0 && h > 0 && shape > 0)) return null;
  if (Math.abs(w / h - shape) / shape <= tolerance) return null;
  if (w / h > shape) {
    const cw = Math.round(h * shape);
    return { x: Math.floor((w - cw) / 2), y: 0, w: cw, h };
  }
  const ch = Math.round(w / shape);
  return { x: 0, y: Math.floor((h - ch) / 2), w, h: ch };
}

/** What the crop step did: the file to upload and, when it trimmed, the sizes before and after. */
export interface Fitted {
  file: File;
  cropped: { from: [number, number]; to: [number, number] } | null;
}

/**
 * Crops a picture in the browser to the app's shape before upload (v1.1.4 rejects other shapes with
 * 422 IMAGE_ASPECT_RATIO). Centre crop, same file type (JPEG at 0.92). Specs replace this service with a stub.
 */
@Injectable({ providedIn: 'root' })
export class ImageCropper {
  async fit(file: File, shape: number): Promise<Fitted> {
    const bmp = await createImageBitmap(file);
    try {
      const box = cropBox(bmp.width, bmp.height, shape);
      if (!box) return { file, cropped: null };
      const canvas = document.createElement('canvas');
      canvas.width = box.w;
      canvas.height = box.h;
      canvas.getContext('2d')!.drawImage(bmp, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      const type = file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.92));
      if (!blob) throw new Error('crop failed');
      return { file: new File([blob], file.name, { type }), cropped: { from: [bmp.width, bmp.height], to: [box.w, box.h] } };
    } finally {
      bmp.close();
    }
  }
}

/** Words for a 422 IMAGE_ASPECT_RATIO reply (`details {expected, actual_ratio, width, height}`). */
export function aspectProblem(details: unknown, spec: ImageSpec): string {
  const d = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>;
  const expected = typeof d['expected'] === 'string' ? d['expected'] : (spec.ratioLabel ?? '');
  const ar = Number(d['actual_ratio']);
  const size = Number(d['width']) && Number(d['height']) ? ` (${d['width']} × ${d['height']} px)` : '';
  const actual = ar > 0 ? (ar >= 1 ? ar.toFixed(2) + ':1' : '1:' + (1 / ar).toFixed(2)) : 'a different shape';
  return `The server did not take this picture: it must be ${expected}${expected ? ' ' : ''}(${spec.shapeName}), and this one is ${actual}${size}. Crop it to ${expected || 'that shape'} and upload it again.`;
}

/** One picture as the server describes it (v1.1.3 `photo.live` / `photo.draft`). */
export interface Photo {
  fileId: string | null;
  /** Ready to show: the public path or a signed URL. Null on older servers (sign it with `GET /files/:id/url`). */
  url: string | null;
  /** When a signed URL stops working (null: it does not expire). */
  expiresAt: string | null;
}

/** The picture on one copy of a record; the pending picture falls back to the live one when there is no draft. */
export function photoOf(x: ContentItem | null | undefined, copy: ImageCopy = 'draft', field = IMAGE_FIELD): Photo | null {
  if (!x) return null;
  const which: ImageCopy = copy === 'live' || !x['draft'] ? 'live' : 'draft';
  const photo = x['photo'] as Record<string, Record<string, unknown> | null> | null | undefined;
  if (photo && typeof photo === 'object' && which in photo) {
    const p = photo[which];
    if (!p) return null;
    const url = typeof p['url'] === 'string' && p['url'] ? (p['url'] as string) : null;
    const fileId = typeof p['file_id'] === 'string' ? (p['file_id'] as string) : null;
    return url || fileId ? { fileId, url, expiresAt: typeof p['expires_at'] === 'string' ? (p['expires_at'] as string) : null } : null;
  }
  // A record with live/draft copies keeps the id on the copy; a flat record (an event) keeps it on itself.
  const held = x[which] as Record<string, unknown> | null | undefined;
  const v = readImage(held && typeof held === 'object' ? held[field] : x[field]);
  return v ? (isImageUrl(v) ? { fileId: null, url: v, expiresAt: null } : { fileId: v, url: null, expiresAt: null }) : null;
}

/** What a thumbnail shows: the ready URL, else the file id to sign. */
export function imageOf(x: ContentItem | null | undefined, copy: ImageCopy = 'draft', field = IMAGE_FIELD): string | null {
  const p = photoOf(x, copy, field);
  return p ? (p.url ?? p.fileId) : null;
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
  if (!x?.['draft'] || !x?.['live']) return false;
  const a = photoOf(x, 'draft');
  const b = photoOf(x, 'live');
  return (a?.fileId ?? a?.url ?? null) !== (b?.fileId ?? b?.url ?? null);
}

/** Puts a picture id into a write body. */
export function withImage(body: Record<string, unknown>, fileId: string | null | undefined, field = IMAGE_FIELD): Record<string, unknown> {
  return fileId === undefined ? body : { ...body, [field]: fileId };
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

  /**
   * A URL the browser can show, cached until shortly before its `expires_at`; after that a fresh one is asked for.
   * v1.1.5: the signed `url` is used as the server built it (on `PUBLIC_BASE_URL`), loaded by `<img>` or links with no
   * credentials (no cookies are involved: the signature is in the query). The server now serves the bytes
   * cross-site to the portal origins in its `CORS_ORIGINS`.
   */
  async url(fileId: string): Promise<string> {
    if (isImageUrl(fileId)) return this.resolve(fileId);
    const hit = this.urls.get(fileId);
    if (hit && hit.until > Date.now()) return hit.url;
    const r = await this.api.get<{ url?: string; path?: string; expires_at: string }>('/files/' + encodeURIComponent(fileId) + '/url');
    const url = this.resolve(r.url || r.path || '');
    this.urls.set(fileId, { url, until: Date.parse(r.expires_at) - 30_000 || Date.now() + 60_000 });
    return url;
  }

  /** Drops a cached link (it failed to load or has expired), so the next `url()` signs a new one. */
  forget(fileId: string) {
    this.urls.delete(fileId);
  }

  /**
   * Where to load a server picture link from. A root-relative path (`/api/v1/public-files/…`) goes on the API origin.
   * An absolute link is used as is, except when the portal reaches the API through its own origin (a same-origin
   * proxy, as in local runs): then a link on the API's own path keeps its path and query on that origin.
   */
  resolve(url: string): string {
    const here = typeof location !== 'undefined' ? location.href : 'http://localhost/';
    const apiBase = new URL(this.api.url('/'), here);
    if (url.startsWith('/') && !url.startsWith('//')) return new URL(url, apiBase.origin).toString();
    if (apiBase.origin !== new URL(here).origin) return url;
    try {
      const u = new URL(url);
      const prefix = apiBase.pathname.replace(/\/$/, '');
      if (u.origin !== apiBase.origin && prefix && u.pathname.startsWith(prefix + '/')) return apiBase.origin + u.pathname + u.search;
    } catch {
      // Not a URL: shown as given.
    }
    return url;
  }

  upload(file: File, purpose: string): Promise<Upload> {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', file);
    return this.api.post<Upload>('/files', form);
  }
}
