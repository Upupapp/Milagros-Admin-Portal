import { Injectable, inject } from '@angular/core';
import { AccessService, canOpenSub } from './access';
import { API_CONFIG } from './api-config';
import { ContentImages } from './content-image';
import { ResidentsApi } from './residents-api';

/**
 * A household member's photo on the member cards (household vulnerability Proposal B, owner, 10 Dec 2026): the selfie
 * the resident sent with their latest verification, read through the endpoints the verification review already uses.
 * The resident's record names the latest verification (`latest_verification_id`), the verification names its selfie
 * (`selfie_file_id`), and `GET /files/{id}/url` signs it (the server audits each one it signs for staff).
 *
 * Shown only in an API build and only to someone who opens both the Resident registry and the Verification queue (the
 * server's rule for those two reads). Anything missing (no account, no verification, no selfie, a refusal or a load
 * error) leaves the card on the member's initials. Each account is looked up once per signed-in person.
 */
@Injectable({ providedIn: 'root' })
export class MemberPhotos {
  private readonly config = inject(API_CONFIG);
  private readonly access = inject(AccessService);
  private readonly residents = inject(ResidentsApi);
  private readonly images = inject(ContentImages);
  /** The person the cache below was filled for: another person (or View as) starts it again. */
  private who = '';
  /** Account id → its latest selfie's file id (null: none to show). */
  private readonly files = new Map<string, Promise<string | null>>();

  /** May this person see residents' selfies here at all. */
  allowed(): boolean {
    if (this.config.mode !== 'api') return false;
    const me = this.access.current();
    return canOpenSub(me, 'residents', 'resident-registry') && canOpenSub(me, 'residents', 'verification-queue');
  }

  /** A URL the browser can show for this account's selfie, or null for the initials. Never throws. */
  async url(accountId: string | null | undefined, fresh = false): Promise<string | null> {
    if (!accountId || !this.allowed()) return null;
    try {
      const fid = await this.fileOf(accountId);
      if (!fid) return null;
      if (fresh) this.images.forget(fid);
      return await this.images.url(fid);
    } catch {
      return null;
    }
  }

  private fileOf(accountId: string): Promise<string | null> {
    const me = this.access.current();
    const who = me.id + '|' + JSON.stringify(me.scope);
    if (who !== this.who) {
      this.who = who;
      this.files.clear();
    }
    let hit = this.files.get(accountId);
    if (!hit) {
      hit = this.lookUp(accountId);
      this.files.set(accountId, hit);
    }
    return hit;
  }

  private async lookUp(accountId: string): Promise<string | null> {
    try {
      const r = await this.residents.resident(accountId);
      if (!r.latest_verification_id) return null;
      const v = await this.residents.verification(r.latest_verification_id);
      return v.submission.selfie_file_id ?? null;
    } catch {
      return null;
    }
  }
}
