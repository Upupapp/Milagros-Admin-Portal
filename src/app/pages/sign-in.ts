import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { resetAll } from '../core/persist';
import { AccessService } from '../core/access';
import { ApiClient, ApiError, describeError } from '../core/api-client';
import { TABS } from '../core/nav';
import { initials } from '../core/ui';

/** Sign-in: email and password against the backend (API mode), or choose a sample account (local mode). */
@Component({
  selector: 'app-sign-in',
  template: `
    <div class="page">
      <section class="brand">
        <!-- The owner's hillside photo (19 Nov 2026), upscaled with Real-ESRGAN, under the brand green. Decorative: no caption, no place named. -->
        <img class="photo" src="img/signin-hills.webp" srcset="img/signin-hills-1000.webp 1000w, img/signin-hills.webp 1800w"
             sizes="(max-width: 760px) 100vw, 60vw" alt="" decoding="async" fetchpriority="high" />
        <div class="tint"></div>
        <svg class="rings" viewBox="0 0 600 900" preserveAspectRatio="xMaxYMin slice" aria-hidden="true">
          <circle class="halo" cx="600" cy="0" r="420" />
          <circle class="halo" cx="600" cy="0" r="260" />
          <path class="arc" d="M300 900 C 360 620, 470 470, 610 420" />
        </svg>
        <div class="veil"></div>
        <div class="brand-in">
          <img src="img/seal.png" alt="Seal of the Municipality of Milagros" width="64" height="64" />
          <p class="hello">Hamos sa Milagros!</p>
          <h1>Milagros Admin</h1>
          <p>One place to manage everything residents see in the Milagros, Masbate app.</p>
        </div>
      </section>
      <main class="panel">
        <div class="stack" style="gap: var(--s-1)">
          <h2>Sign in</h2>
          @if (api) {
            <p class="muted" style="font-size: var(--fs-md); line-height: 1.5">Sign in with your LGU staff email and password.</p>
          } @else {
            <p class="muted" style="font-size: var(--fs-md); line-height: 1.5">This is a demo with sample accounts and no passwords. Choose one to see the portal as that person.</p>
          }
        </div>
        @if (api) {
          <form class="detail signin" (submit)="submit($event, ident.value, pw.value)" novalidate>
            @if (notice()) { <p class="note warn" role="status">{{ notice() }}</p> }
            <label class="field">{{ emailOnly() ? 'Staff email' : 'Email or mobile number' }}<input #ident name="identifier" type="text" autocomplete="username" spellcheck="false" [readOnly]="busy()" (input)="error.set('')" /></label>
            <div class="field">
              <label for="signin-pw">Password</label>
              <span class="pw">
                <input #pw id="signin-pw" name="password" [type]="showPw() ? 'text' : 'password'" autocomplete="current-password" [readOnly]="busy()" (input)="error.set('')" />
                <button type="button" class="eye" (click)="showPw.set(!showPw())" [attr.aria-label]="showPw() ? 'Hide password' : 'Show password'" [attr.aria-pressed]="showPw()">{{ showPw() ? 'Hide' : 'Show' }}</button>
              </span>
            </div>
            @if (error()) { <p class="note bad" role="alert" aria-live="assertive">{{ error() }}</p> }
            <button type="submit" class="btn primary go" [disabled]="busy()">{{ busy() ? 'Signing in…' : 'Sign in' }}</button>
          </form>
          <section class="dev" aria-label="Demo sign-in information">
            <p>Your access and records come from the LGU system. Use only approved test accounts and sample data.</p>
            @if (demo().length) { <h3>Demo accounts</h3><p>These accounts are for testing only.</p><ul class="emails">@for (e of demo(); track e) { <li>{{ e }}</li> }</ul> }
          </section>
        } @else {
        <ul>
          @for (p of people(); track p.id) {
            <li>
              <button type="button" class="acct lift" (click)="enter(p.id)">
                <span class="avatar" [class]="'avatar tone-' + (p.superAdmin ? 'brand' : 'brand-soft')" style="width: var(--ctl-lg); height: var(--ctl-lg); font-size: var(--fs-md)">{{ p.initials }}</span>
                <span class="stack" style="gap: var(--s-0); flex: 1; text-align: left"><b>{{ p.name }}</b><small>{{ p.role }} · {{ p.scope }}</small></span>
                <small>{{ p.tabs }} of 14 tabs</small>
              </button>
            </li>
          }
        </ul>
        <p class="muted" style="line-height: 1.5">Real sign-in with passwords comes later. Do not enter real resident data here.</p>
        }
        @if (!api) {
        <div class="wrap" style="align-items: center; gap: var(--s-2)">
          <button type="button" class="btn small" [class.danger]="sure" (click)="reset()">{{ sure ? 'Click again to clear every change' : 'Reset sample data' }}</button>
          <span class="muted">Everything changed in this browser is kept here until it is reset.</span>
        </div>
        }
      </main>
    </div>
  `,
  styles: `
    .page { min-height: 100vh; display: flex; flex-wrap: wrap; background: var(--overview-mesh); }
    .brand { position: relative; flex: 1 1 380px; min-height: 280px; background: var(--banner); color: var(--white); display: flex; align-items: flex-end; overflow: hidden; }
    .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; } .tint { position: absolute; inset: 0; background: var(--banner); opacity: .8; } .veil { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(18, 46, 0, 0) 45%, rgba(18, 46, 0, .35) 100%); }
    .brand-in { position: relative; padding: var(--s-6); display: flex; flex-direction: column; gap: var(--s-2); max-width: 460px; }
    .brand-in > img { border-radius: 50%; background: var(--white); padding: var(--s-0); }
    .hello { font-size: var(--fs-3xl); font-weight: 600; letter-spacing: -.8px; line-height: 1.15; color: var(--gold-300); } h1 { font-size: var(--fs-xl); font-weight: 600; letter-spacing: -.3px; } .brand-in p:last-child { font-size: var(--fs-md); line-height: 1.55; color: var(--brand-100); }
    .panel { flex: 1 1 420px; padding: var(--s-6); background: radial-gradient(900px 380px at 100% 0, var(--glow), var(--glow-clear) 70%) no-repeat; display: flex; flex-direction: column; justify-content: center; gap: var(--s-4); max-width: 640px; }
    h2 { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--s-2); }
    .acct { width: 100%; min-height: var(--ctl-xl); padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); cursor: pointer; display: flex; align-items: center; gap: var(--s-3); }
    .acct b { font-size: var(--fs-md); font-weight: 500; } .acct small { font-size: var(--fs-xs); color: var(--muted); }
    .signin, .dev { max-width: 420px; } .signin .go { width: 100%; min-height: var(--ctl-lg); justify-content: center; font-size: var(--fs-lg); }
    .pw { position: relative; display: block; } .signin .pw input { padding-right: calc(var(--s-8) + var(--s-4)); }
    .eye { position: absolute; right: var(--s-1); top: 50%; transform: translateY(-50%); min-height: var(--ctl-sm); padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--brand-700); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .eye:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
    .dev { display: flex; flex-direction: column; gap: var(--s-2); padding: var(--s-3); border: 1px solid var(--brand-100); border-radius: var(--r-lg); background: var(--brand-wash); color: var(--slate); font-size: var(--fs-sm); line-height: 1.5; }
    .dev h3 { font-size: var(--fs-xs); font-weight: 500; letter-spacing: 1px; text-transform: uppercase; color: var(--slate); }
    .dev .emails { gap: 0; font-family: ui-monospace, monospace; color: var(--ink); }
    @media (max-width: 760px) { .brand-in, .panel { padding: var(--s-4); } }
  `,
})
export class SignIn implements OnInit {
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly client = inject(ApiClient);
  protected readonly api = this.access.mode === 'api';
  protected readonly busy = signal(false);
  /** Shows the password as text while on. */
  protected readonly showPw = signal(false);
  protected readonly error = signal('');
  /** Why the last session ended (expired, server unreachable), shown once above the form. */
  protected readonly notice = signal(this.endedNotice());
  /** Mock-auth staff emails, listed only when the server offers its dev account list. */
  protected readonly demo = signal<string[]>([]);
  protected readonly emailOnly = signal(true);

  ngOnInit() {
    if (!this.api) return;
    this.access.endedReason.set(null);
    this.client
      .get<{ provider: string; dev_accounts?: { items?: { kind: string; email?: string }[] } }>('/auth/methods', { anonymous: true })
      .then((r) => {
        this.emailOnly.set(r.provider !== 'mock');
        this.demo.set(
          r.provider === 'mock' ? (r.dev_accounts?.items ?? []).filter((u) => u.kind === 'staff' && !!u.email).map((u) => u.email!) : [],
        );
      })
      .catch(() => {
        this.emailOnly.set(true);
        this.demo.set([]);
      });
  }

  private endedNotice() {
    const code = this.access.endedReason();
    return code ? describeError(new ApiError(code === 'NETWORK' ? 0 : 401, code, '')) : '';
  }

  protected async submit(event: Event, identifier: string, password: string) {
    event.preventDefault();
    if (this.busy()) return;
    if (!identifier.trim() || !password) {
      this.error.set('Enter your email or mobile number and your password.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.access.signInWithPassword(identifier, password);
      await this.router.navigateByUrl('/');
    } catch (e) {
      this.error.set(describeError(e));
    } finally {
      this.busy.set(false);
    }
  }
  protected readonly people = () =>
    this.access.all().map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      superAdmin: p.superAdmin,
      initials: initials(p.name),
      scope: p.scope === 'lgu' ? 'Whole LGU' : p.scope.length ? 'Brgy. ' + p.scope.join(', ') : 'No barangay yet',
      tabs: p.superAdmin ? TABS.length : Object.keys(p.tabs).length,
    }));

  protected sure = false;
  /** Clears every saved change and starts again from the sample data. */
  protected reset() {
    if (!this.sure) {
      this.sure = true;
      return;
    }
    resetAll();
    location.reload();
  }

  protected enter(id: string) {
    this.access.signIn(id);
    void this.router.navigateByUrl('/');
  }
}
