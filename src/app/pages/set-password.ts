import { Location } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { StaffPassword } from '../core/staff-password';
import { ChoosePassword } from './choose-password';

/**
 * Where the link in a staff member's email lands (decided 26 Dec 2026): they choose their own password, then sign in. The
 * link's secret part comes after the # and is taken out of the address at once, so it stays in no history and no screenshot.
 */
@Component({
  selector: 'app-set-password',
  imports: [ChoosePassword, RouterLink],
  host: { class: 'detail' },
  template: `
    <main class="card stack">
      <p class="eyebrow">Milagros Admin</p>
      <h1>Choose your password</h1>
      @if (done()) {
        <p class="note ok" role="status">Your password is saved. Sign in with your staff email and this password.</p>
        <a class="btn primary" routerLink="/sign-in">Sign in</a>
      } @else if (!token) {
        <p class="note warn" role="status">This link is not complete. Open it again from the email. If it still doesn’t work, ask the Super Admin for a new one.</p>
        <a class="btn" routerLink="/sign-in">Go to Sign in</a>
      } @else {
        <app-choose-password [save]="save" (saved)="done.set(true)" />
        <p class="muted">The link works once, for 24 hours. If it no longer works, ask the Super Admin for a new one.</p>
      }
    </main>
  `,
  styles: `
    :host { display: grid; place-items: center; min-height: 100dvh; padding: var(--s-4); background: var(--brand-50); }
    main { width: min(100%, 460px); gap: var(--s-3); } h1 { font-size: var(--fs-xl); font-weight: 600; } p { font-size: var(--fs-md); line-height: 1.55; }
    .eyebrow { color: var(--brand-700); font-weight: 500; } .btn { width: 100%; justify-content: center; }
  `,
})
export class SetPasswordPage {
  private readonly passwords = inject(StaffPassword);
  private readonly access = inject(AccessService);
  protected readonly token: string;
  protected readonly done = signal(false);

  constructor() {
    const location = inject(Location);
    this.token = new URLSearchParams(location.path(true).split('#')[1] ?? '').get('t') ?? '';
    if (this.token) location.replaceState('/set-password');
  }

  protected readonly save = async (password: string) => {
    await this.passwords.finish(this.token, password);
    // Somebody else may still be signed in on this computer: the next page is Sign in, not their portal.
    if (this.access.signedIn()) this.access.signOut();
  };
}
