import { Injectable, inject } from '@angular/core';
import { ApiClient, ApiError, toApiError } from './api-client';
import { OReceipt } from './centre-configuration-api';
import { noAnswer } from './lost-answer';
export interface OriginalLimits {
  max_bytes: number;
  max_envelope_bytes: number;
  max_image_pixels: number;
  max_image_edge: number;
  max_frames: number;
  max_pdf_pages: number;
  parser_timeout_ms: number;
  worker_old_heap_mib: number;
  worker_young_heap_mib: number;
  transfer_timeout_ms: number;
  concurrent_transfers: number;
  declared_intents_per_configuration: number;
  declared_intents_total: number;
  all_intents_per_configuration: number;
  all_intents_total: number;
  scan_status: 'skipped' | 'metadefender';
  purge_available: false;
  os_memory_sandbox: false;
}
export interface OriginalContext {
  person_id: string;
  actions: string[];
  limits: OriginalLimits;
}
export interface OriginalTarget {
  configuration_id: string;
  evidence_id: string;
}
export interface OriginalIntent extends OriginalTarget {
  client_uuid: string;
  intent_version: number;
  state: 'reserved' | 'receiving' | 'committed' | 'closed_without_commit';
  file_id: string | null;
  committed_at: string | null;
  closed_at: string | null;
  definitive_no_publication: boolean;
  purge_available: false;
}
export interface OriginalFile {
  id: string;
  purpose: 'centre_configuration_evidence';
  mime: string;
  size: number;
  sha256: string;
  original_name: string | null;
  uploaded_at: string;
  uploaded_by: string;
  scan_status: 'skipped' | 'clean' | 'infected' | 'pending';
  available: boolean;
  retention_policy: 'unknown_no_purge';
}
export interface OriginalEvent extends OriginalTarget {
  file_id: string;
  action: 'attach' | 'unlink';
  reason: string | null;
  actor_user_id: string;
  recorded_at: string;
  configuration_version: number;
  evidence_version: number;
  dependency_revision: number;
  file: OriginalFile | null;
}
export interface Originals extends OriginalTarget {
  configuration_version: number;
  evidence_version: number;
  private_fields: 'included' | 'withheld';
  history_fields: 'included' | 'withheld';
  current: OriginalFile | null;
  history: OriginalEvent[];
  purge_available: false;
}
export interface OriginalVersions {
  expected_version: number;
  expected_configuration_version: number;
  profile_revision: number;
}
export interface OriginalDeclaration {
  size: number;
  sha256: string;
  original_name: string;
}
@Injectable({ providedIn: 'root' })
export class CentreOriginalsApi {
  private api = inject(ApiClient);
  root(t: OriginalTarget) {
    return (
      '/staff/centre-configurations/' +
      encodeURIComponent(t.configuration_id) +
      '/evidence/' +
      encodeURIComponent(t.evidence_id) +
      '/originals'
    );
  }
  context(signal?: AbortSignal) {
    return this.api.get<OriginalContext>('/staff/centre-original-context', { signal });
  }
  get(t: OriginalTarget, signal?: AbortSignal) {
    return this.api.get<Originals>(this.root(t), { signal });
  }
  intent(t: OriginalTarget, uuid: string, signal?: AbortSignal) {
    return this.api.get<OriginalIntent>(this.root(t) + '/intents/' + encodeURIComponent(uuid), { signal });
  }
  file(t: OriginalTarget, uuid: string, signal?: AbortSignal) {
    return this.api.get<OriginalFile>(this.root(t) + '/intents/' + encodeURIComponent(uuid) + '/file', { signal });
  }
  reserve(t: OriginalTarget, uuid: string, versions: OriginalVersions, declaration: OriginalDeclaration) {
    return this.api.post<OriginalIntent>(this.root(t) + '/intents', { client_uuid: uuid, ...versions, declaration }, { retried: true });
  }
  cancel(t: OriginalTarget, uuid: string) {
    return this.api.post<OriginalIntent>(this.root(t) + '/intents/' + encodeURIComponent(uuid) + '/cancel', {}, { retried: true });
  }
  link(t: OriginalTarget, kind: 'attach' | 'unlink', uuid: string, file_id: string, versions: OriginalVersions, reason?: string) {
    return this.api.post<OReceipt>(
      this.root(t) + '/' + kind,
      { client_uuid: uuid, file_id, ...versions, ...(kind === 'unlink' ? { reason } : {}) },
      { retried: true },
    );
  }
  /** One XHR attempt: no refresh, retry, replay or resume. Progress is transfer only. */
  transfer(
    t: OriginalTarget,
    uuid: string,
    file: File,
    progress: (loaded: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<OriginalIntent> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      if (this.api.viewAs()) {
        reject(new ApiError(403, 'VIEW_AS_READ_ONLY', 'Use your actual account'));
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', this.api.url(this.root(t) + '/intents/' + encodeURIComponent(uuid) + '/transfer'));
      xhr.setRequestHeader('accept', 'application/json');
      const token = this.api.token();
      if (!token) {
        reject(new ApiError(401, 'UNAUTHORIZED', 'Sign in required'));
        return;
      }
      xhr.setRequestHeader('authorization', 'Bearer ' + token);
      xhr.timeout = 65000;
      const abort = () => xhr.abort();
      signal.addEventListener('abort', abort, { once: true });
      const finish = () => signal.removeEventListener('abort', abort);
      xhr.upload.onprogress = (e) => progress(e.loaded, e.lengthComputable ? e.total : 0);
      xhr.onerror = () => {
        finish();
        reject(new ApiError(0, 'NETWORK', 'Transfer outcome unknown'));
      };
      xhr.ontimeout = () => {
        finish();
        reject(new ApiError(0, 'TIMEOUT', 'Transfer outcome unknown'));
      };
      xhr.onabort = () => {
        finish();
        reject(new DOMException('Outcome unknown after abort', 'AbortError'));
      };
      xhr.onload = () => {
        finish();
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new ApiError(0, 'INVALID_RESPONSE', 'Transfer outcome unknown'));
          }
        } else {
          void toApiError(new Response(xhr.responseText, { status: xhr.status, statusText: xhr.statusText })).then(reject);
        }
      };
      const body = new FormData();
      body.append('file', file, file.name);
      xhr.send(body);
    });
  }
  /** Authenticated bytes only; no signed URL or automatic retry. */
  async download(t: OriginalTarget, file: OriginalFile, signal: AbortSignal, intent?: string) {
    if (this.api.viewAs()) throw new ApiError(403, 'VIEW_AS_FORBIDDEN', 'Use your actual account');
    const token = this.api.token();
    if (!token) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in required');
    const suffix = intent ? '/intents/' + encodeURIComponent(intent) + '/download' : '/files/' + encodeURIComponent(file.id) + '/download';
    const r = await fetch(this.api.url(this.root(t) + suffix), {
      headers: { authorization: 'Bearer ' + token },
      signal,
      cache: 'no-store',
    });
    if (!r.ok) throw await toApiError(r);
    if (
      !r.headers.get('content-disposition')?.startsWith('attachment;') ||
      r.headers.get('content-type')?.split(';')[0] !== file.mime ||
      r.headers.get('content-length') !== String(file.size) ||
      r.headers.get('x-content-type-options') !== 'nosniff' ||
      !r.headers.get('cache-control')?.includes('no-store')
    )
      throw new ApiError(0, 'ORIGINAL_UNAVAILABLE', 'Original download headers did not match');
    const bytes = await r.arrayBuffer();
    if (bytes.byteLength !== file.size || (await originalDigest(bytes)) !== file.sha256)
      throw new ApiError(0, 'ORIGINAL_UNAVAILABLE', 'Original integrity check failed');
    return bytes;
  }
}
export async function originalDigest(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}
/** The server said no, so nothing was saved. Three of its 503s are just as sure: it stopped before it wrote anything. */
export const saidNo = (e: unknown): e is ApiError =>
  !noAnswer(e) ||
  (e instanceof ApiError && e.status === 503 && ['ORIGINAL_BUSY', 'ORIGINAL_QUOTA', 'ORIGINAL_UNAVAILABLE'].includes(e.code));
/** The largest original the server takes (10 MiB). */
export const ORIGINAL_MAX_BYTES = 10 * 1024 * 1024;
/** The file's type from its first bytes: a JPEG, PNG or WebP photo, or a PDF; '' for anything else. */
export function originalMime(a: Uint8Array): string {
  const text = (from: number, to: number) => new TextDecoder().decode(a.slice(from, to));
  if (a[0] === 255 && a[1] === 216 && a[2] === 255) return 'image/jpeg';
  if (a.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => a[i] === v)) return 'image/png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(0, 5) === '%PDF-') return 'application/pdf';
  return '';
}
