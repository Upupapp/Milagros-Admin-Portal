import { Injectable, inject } from '@angular/core';
import { API_CONFIG } from './api-config';
import { ApiClient, ApiError, describeError, toApiError } from './api-client';
import { ContentImages } from './content-image';

/**
 * The resident's uploaded files on a request, for staff (P2-TUL-02, IG-10).
 *
 * - `GET /files/:id` gives the name, type and size (backend `FileDto`). It reads no file bytes.
 * - `GET /files/:id/url` gives a short-lived signed link (FILES_URL_TTL_S, default 300 s). A link is asked for only
 *   when a person opens the file (or a request's Requirements tab shows a small image's thumbnail), is used once,
 *   and is never cached or stored: the next open asks for a new one. A link that has already expired when it is used
 *   (403 URL_EXPIRED) is asked for again, once.
 * - The bytes are fetched without credentials and without the HTTP cache, and are held in memory only (an object URL
 *   that the caller revokes). Nothing here logs a link or a file's contents.
 * - Known limit (L1): when the signed-link fetch fails (404, 503), Chrome itself writes "Failed to load resource" with
 *   the full URL, signature included, to the DevTools console. Page code cannot suppress that browser message. The
 *   link is short-lived (FILES_URL_TTL_S), is for that one file, and the console is local to the staff member's
 *   browser; nothing is sent anywhere or stored.
 *
 * Who may read a file is the backend's rule (`assertCanRead`; IG-04, Q-17). The portal only shows what it answers.
 */

/** File metadata, as the backend sends it (`File` in the OpenAPI document). */
export interface FileMeta {
  id: string;
  purpose: string;
  mime: string;
  size: number;
  original_name: string | null;
  scan_status?: 'skipped' | 'clean' | 'infected' | 'pending' | string;
  width?: number | null;
  height?: number | null;
  created_at?: string;
  /** Portal only: a synthetic placeholder in sample mode, with no file behind it. */
  sample?: boolean;
}

export type FileKind = 'image' | 'pdf' | 'other';

/** How the page opens a file: images inline, PDFs in a new tab, anything else as a download. */
export function fileKind(mime: string | null | undefined): FileKind {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  return 'other';
}

const TYPE_NAMES: Record<string, string> = {
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
  'image/heic': 'HEIC image',
  // E2E (11 Dec 2026): an incident's video read as "video/mp4".
  'video/mp4': 'MP4 video',
  'application/pdf': 'PDF',
};

/** "JPEG image", "PDF"; an unknown type is shown as the server sent it. */
export function fileType(mime: string | null | undefined): string {
  const m = (mime ?? '').toLowerCase();
  return TYPE_NAMES[m] ?? (m || 'Unknown type');
}

/** 512 B, 84 KB, 1.2 MB. */
export function fileSize(bytes: number | null | undefined): string {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b < 0) return 'Size unknown';
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
  return (b / 1024 / 1024).toFixed(1).replace(/\.0$/, '') + ' MB';
}

/** The name the resident's file had, or "Attachment 2" when the server has none. */
export function fileName(meta: Pick<FileMeta, 'original_name'> | null | undefined, index: number): string {
  const n = meta?.original_name?.trim();
  return n || 'Attachment ' + (index + 1);
}

export const FILE_COPY = {
  forbidden: "You don't have access to this file.",
  removed: 'This file was removed.',
  storage: 'File storage is unavailable, try again.',
  expired: 'The file link expired before it opened. Check the computer clock and try again.',
  /** Said after handing a PDF to its viewer tab: with noopener the portal cannot see whether a pop-up blocker stopped it. */
  pdfOpened: 'The PDF was sent to a new tab. If no tab opened, allow pop-ups for this portal and press Open PDF again.',
  sample: 'Sample data: there is no real file to open.',
} as const;

/** What a person reads when a file cannot be listed or opened. */
export function fileProblem(e: unknown): string {
  if (e instanceof ApiError) {
    // Asked for again once already (see FilesApi.bytes): the computer's clock may be off.
    if (e.code === 'URL_EXPIRED') return FILE_COPY.expired;
    if (e.status === 403) return FILE_COPY.forbidden;
    if (e.status === 404) return FILE_COPY.removed;
    if (e.code === 'STORAGE_UNAVAILABLE') return FILE_COPY.storage;
  }
  return describeError(e);
}

/** A synthetic placeholder for a requirement in sample mode (never a real document). */
export function sampleFiles(requirement: string): FileMeta[] {
  const slug =
    requirement
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'requirement';
  const photo = /\b(id|photo|picture)\b/i.test(requirement);
  return [
    {
      id: 'sample-' + slug,
      purpose: 'requirement',
      mime: photo ? 'image/jpeg' : 'application/pdf',
      size: photo ? 86_016 : 142_336,
      original_name: 'Sample ' + slug + (photo ? '.jpg' : '.pdf'),
      sample: true,
    },
  ];
}

@Injectable({ providedIn: 'root' })
export class FilesApi {
  private readonly api = inject(ApiClient);
  private readonly links = inject(ContentImages);
  /** Local (sample) mode: there is no server, so attachments are synthetic placeholders. */
  readonly sample = inject(API_CONFIG).mode !== 'api';

  meta(id: string): Promise<FileMeta> {
    return this.api.get<FileMeta>('/files/' + encodeURIComponent(id));
  }

  /** A paper a resident brought to the counter, for the request about to be filed (the server keeps it to that request). */
  uploadRequirement(file: File): Promise<FileMeta> {
    const data = new FormData();
    data.append('file', file, file.name);
    return this.api.post<FileMeta>('/files', data, { query: { purpose: 'requirement' }, retryUnauthorized: false });
  }

  /** A new signed link for this one open. Not cached: an old link may have expired. */
  private async link(id: string): Promise<string> {
    const r = await this.api.get<{ url?: string; path?: string; expires_at?: string }>('/files/' + encodeURIComponent(id) + '/url');
    const url = r?.url || r?.path;
    if (!url) throw new ApiError(502, 'HTTP_502', 'No file link in the reply');
    return this.links.resolve(url);
  }

  /** The file's bytes through a fresh signed link; an expired link is asked for again, once. */
  async bytes(id: string, signal?: AbortSignal): Promise<Blob> {
    for (let attempt = 0; ; attempt++) {
      const url = await this.link(id);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let res: Response;
      // On a 404 or 503 the browser logs this URL in the console by itself (see L1 above); the portal never does.
      try {
        res = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal });
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e;
        throw new ApiError(0, 'NETWORK', 'Network error');
      }
      if (res.ok) return res.blob();
      const err = await toApiError(res);
      if (err.status === 403 && err.code === 'URL_EXPIRED' && attempt === 0) continue;
      throw err;
    }
  }
}
