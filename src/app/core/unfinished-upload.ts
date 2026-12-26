import { Injectable, inject } from '@angular/core';
import { ApiError } from './api-client';
import { API_CONFIG } from './api-config';
import { CentreOriginalsApi, OriginalIntent, OriginalTarget } from './centre-originals-api';

type Note = OriginalTarget & { uuid: string; sending: number };
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** A page gives up on a file after 65 seconds, so later than this nothing of it is still on its way. */
const SENDING_MS = 90_000;
/** The server refused a new upload for one this browser knows nothing of. */
export const OTHER_UPLOAD_OPEN =
  'Another upload of yours is still open, maybe on another computer. Cancel it there in Evidence files, or wait 5 minutes and try again.';

/**
 * The evidence file this person started to upload and didn't finish (review of 25 Dec 2026, no. 4). The server takes no other
 * file of theirs, at any center, until that upload is canceled or stood still for 5 minutes, and only the tab that started it
 * knew which one it was: once that tab was closed on a weak line, they had to wait. So its numbers stay in this browser, never the file or
 * its name, and the next upload cancels it first. A file that did arrive is kept. Without storage all works as before.
 */
@Injectable({ providedIn: 'root' })
export class UnfinishedUpload {
  private readonly api = inject(CentreOriginalsApi);
  private readonly config = inject(API_CONFIG);

  private key(owner: string) {
    return 'milagros.evidence-upload.v1:' + this.config.baseUrl + ':' + owner;
  }
  private read(owner: string): Note | null {
    try {
      const n = JSON.parse(localStorage.getItem(this.key(owner)) ?? 'null') as Note | null;
      return n && [n.uuid, n.configuration_id, n.evidence_id].every((v) => UUID.test(String(v))) ? n : null;
    } catch {
      return null;
    }
  }
  /** Kept before the upload is started, and again as its file begins to be sent. */
  keep(owner: string, t: OriginalTarget, uuid: string, sending = false) {
    const n: Note = { configuration_id: t.configuration_id, evidence_id: t.evidence_id, uuid, sending: sending ? Date.now() : 0 };
    try {
      localStorage.setItem(this.key(owner), JSON.stringify(n));
    } catch {
      // Not kept: a cut-off upload then has to be canceled where it was started, as before.
    }
  }
  /** Its file is no longer being sent, however that ended, so the next upload may cancel it. */
  stopped(owner: string, uuid: string) {
    const n = this.read(owner);
    if (n?.uuid === uuid) this.keep(owner, n, uuid);
  }
  /** Nothing of it is open on the server. */
  forget(owner: string, uuid: string) {
    if (this.read(owner)?.uuid !== uuid) return;
    try {
      localStorage.removeItem(this.key(owner));
    } catch {
      // It stays, and canceling it once more changes nothing.
    }
  }
  /** What the server says of an upload: once it arrived or was canceled, a new one can start. */
  seen(owner: string, i: OriginalIntent | undefined) {
    if (i?.state === 'committed' || i?.state === 'closed_without_commit') this.forget(owner, i.client_uuid);
  }
  /**
   * Before a new upload: cancels the one left behind. '' when the new one can start, else why it can't yet. A server that
   * answers never holds the new one up: when the old one can't be canceled, it says itself what is in the way.
   */
  async clear(owner: string): Promise<string> {
    const n = this.read(owner);
    if (!n) return '';
    if (Math.abs(Date.now() - n.sending) < SENDING_MS)
      return 'Another file of yours is still being uploaded, maybe in another tab. Wait a minute, then try again.';
    try {
      this.seen(owner, await this.api.cancel(n, n.uuid));
      return '';
    } catch (e) {
      return e instanceof ApiError && e.status === 0
        ? 'An earlier upload of yours has to be canceled first, and the server can’t be reached. Nothing was uploaded. Try again when your connection is back.'
        : '';
    }
  }
}
