import { Injectable, inject, signal } from '@angular/core';
import { ApiClient, ApiError } from './api-client';

/** What `POST /staff/me/password` answers. */
export interface PasswordChanged {
  changed: true;
  /** How many other places this person was signed out of. */
  sessions_ended: number;
  /** False when this sign-in ended too, so the person signs in again. */
  session_kept: boolean;
}

/**
 * The server's rule for a new password (Milagros-Backend `src/lib/password-policy.ts`), so the page can say so before it
 * sends anything. The server checks again. Letters and numbers of any alphabet count; a space is not a special character.
 */
export function meetsPasswordRule(pw: string): boolean {
  return (
    [...pw].length >= 8 &&
    pw.length <= 128 &&
    /[\p{Lu}\p{Lt}]/u.test(pw) &&
    /\p{Ll}/u.test(pw) &&
    /\p{Nd}/u.test(pw) &&
    /[^\p{L}\p{M}\p{Nd}\s\p{Cc}\p{Cf}]/u.test(pw)
  );
}

/** Staff changing their own password (W11): whether this server offers it, and the change itself. Passwords are never kept here. */
@Injectable({ providedIn: 'root' })
export class StaffPassword {
  private readonly api = inject(ApiClient);
  /** Whether the server offers it (`password_change` of `GET /auth/methods`); null until it has answered. */
  readonly offered = signal<boolean | null>(null);
  /** Whether the Super Admin can help somebody who can't sign in (`password_reset`), and by email too (`staff_password_link`). */
  readonly reset = signal<boolean | null>(null);
  readonly link = signal(false);
  private asking: Promise<boolean> | null = null;

  /** Asks the server once at a time. A yes is remembered; a server that does not say so (an older one) is a no. */
  ask(): Promise<boolean> {
    if (this.offered() && this.reset()) return Promise.resolve(true);
    this.asking ??= this.api
      .get<{ password_change?: boolean; password_reset?: boolean; staff_password_link?: boolean } | undefined>('/auth/methods', {
        anonymous: true,
      })
      .then((r) => {
        const yes = r?.password_change === true;
        this.offered.set(yes);
        this.reset.set(r?.password_reset === true);
        this.link.set(r?.staff_password_link === true);
        return yes;
      })
      .finally(() => (this.asking = null));
    return this.asking;
  }

  /** Emails a staff member a link to choose a password (Super Admin only). The link itself never comes here. */
  sendLink(id: string) {
    return this.api.post<{ sent_to: string; expires_at: string }>(`/staff/users/${encodeURIComponent(id)}/password-link`, {});
  }
  /** A password for somebody without a mailbox, in this answer only (Super Admin only). */
  oneTime(id: string) {
    return this.api.post<{ password: string; expires_at: string }>(`/staff/users/${encodeURIComponent(id)}/one-time-password`, {});
  }
  /** The new password of whoever opened the link in the email; nobody is signed in. */
  finish(token: string, next: string) {
    return this.api.post<{ changed: true }>('/auth/password-reset', { reset_token: token, new_password: next }, { anonymous: true });
  }

  async change(current: string, next: string): Promise<PasswordChanged> {
    try {
      return await this.api.post<PasswordChanged>('/staff/me/password', { current_password: current, new_password: next });
    } catch (e) {
      // This server can't do it after all (501), or doesn't know the call (an older one): the menu goes too.
      if (e instanceof ApiError && (e.status === 501 || e.status === 404)) this.offered.set(false);
      throw e;
    }
  }
}
