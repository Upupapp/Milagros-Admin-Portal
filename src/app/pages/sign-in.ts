import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { resetAll } from '../core/persist';
import { AccessService } from '../core/access';
import { pageAsked } from '../core/guards';
import { lastPerson } from '../core/session';
import { ApiClient, ApiError, describeError } from '../core/api-client';
import { TABS } from '../core/nav';
import { ASKING_PORTAL, FIRST_PAGE_FAILED, isStaleBuildError } from '../core/stale-build';
import { StaffPassword } from '../core/staff-password';
import { initials } from '../core/ui';
import { ChoosePassword } from './choose-password';
import { SignInWelcome } from './sign-in-welcome';

/** The welcome intro plays once a browser session (sessionStorage); a later visit opens the page directly. */
export const INTRO_KEY = 'milagros-admin.intro-seen';
/** The intro's length, the CSS timeline in sign-in.css. Its end is a timer, so it ends even if no animation runs. */
export const INTRO_MS = 4400;
/** With reduced motion: no intro, a short fade of the page. */
export const CALM_MS = 500;

const matches = (query: string) => typeof matchMedia === 'function' && matchMedia(query).matches;

/** 'play' the intro, a 'calm' fade (reduced motion), or 'none' (seen this session, or storage blocked). */
function introStart(): 'play' | 'calm' | 'none' {
  try {
    if (sessionStorage.getItem(INTRO_KEY) === '1') return 'none';
    sessionStorage.setItem(INTRO_KEY, '1');
  } catch {
    // Without storage the intro would play on every visit: show the page directly instead.
    return 'none';
  }
  return matches('(prefers-reduced-motion: reduce)') ? 'calm' : 'play';
}

/** Sign-in: email and password against the backend (API mode), or choose a sample account (local mode). */
@Component({
  selector: 'app-sign-in',
  imports: [ChoosePassword, SignInWelcome],
  templateUrl: './sign-in.html',
  styleUrl: './sign-in.css',
  host: {
    '[class.intro]': 'intro()',
    '[class.calm]': 'calm()',
    '(document:keydown.escape)': 'endIntro()',
  },
})
export class SignIn implements OnInit {
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly client = inject(ApiClient);
  /** N31: the page asked for before signing in (`authGuard`, or where the session ended); '' after Sign out. */
  private next = pageAsked(this.router.currentNavigation()?.extras.state?.['next']);
  /** Whose session ended here: the page asked for is theirs. '' when nobody was signed in, so a link opens for anyone. */
  private readonly before = this.access.mode === 'api' ? lastPerson() : '';
  protected readonly api = this.access.mode === 'api';
  private readonly checking = signal(false);
  private readonly asking = inject(ASKING_PORTAL);
  /** The password is being checked, or the first page didn't come and the portal is asked whether it answers. */
  protected readonly busy = computed(() => this.checking() || this.asking());
  /** What gets the first page that didn't come after a sign-in (stale-build.ts). */
  private readonly firstPage = inject(FIRST_PAGE_FAILED);
  /**
   * Signed in, but still on this card because the first page didn't come (25 Dec 2026). It looked signed out, so on a shared
   * computer the next person at the same address was in the portal as the last one: the card says it, with Sign out.
   */
  protected readonly unopened = computed(() => !!this.firstPage() && !!this.access.signedIn());
  /** Something was typed since the last sign-in: perhaps by somebody else. */
  private typed = false;
  /** Shows the password as text while on. */
  protected readonly showPw = signal(false);
  protected readonly error = signal('');
  /** They signed in with a one-time password (26 Dec 2026): first they choose their own, in place of the form. */
  protected readonly oneTime = signal<{ identifier: string; password: string } | null>(null);
  private readonly passwords = inject(StaffPassword);
  /** W11: they changed their password and this sign-in ended with it (change-password.ts). */
  private readonly passwordChanged = this.router.currentNavigation()?.extras.state?.['passwordChanged'] === true;
  /** Why the last session ended (expired, server unreachable, password changed), shown once above the form. */
  protected readonly notice = signal(this.endedNotice());
  /** Mock-auth staff emails, listed only when the server offers its dev account list. */
  protected readonly demo = signal<string[]>([]);
  protected readonly emailOnly = signal(true);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The welcome intro is playing. The form is in the page throughout, so it can be used even while this is on. */
  protected readonly intro = signal(false);
  /** The short fade that replaces the intro under reduced motion. */
  protected readonly calm = signal(false);
  private introTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    const start = introStart();
    if (start === 'none') return;
    this.intro.set(start === 'play');
    this.calm.set(start === 'calm');
    this.introTimer = setTimeout(() => this.endIntro(), start === 'play' ? INTRO_MS : CALM_MS);
    inject(DestroyRef).onDestroy(() => clearTimeout(this.introTimer));
  }

  /**
   * Ends the intro (its timer, Skip intro, Escape, or focus moving into the form). On a desktop with a mouse the
   * email field (API build) then takes focus, unless focus is already in the form; never on touch, where it would open the keyboard.
   */
  protected endIntro(focusForm = true) {
    clearTimeout(this.introTimer);
    this.calm.set(false);
    if (!this.intro()) return;
    this.intro.set(false);
    if (!focusForm || !matches('(min-width: 821px) and (pointer: fine)')) return;
    const panel = this.host.nativeElement.querySelector<HTMLElement>('.panel');
    if (panel?.contains(document.activeElement)) return;
    panel?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
  }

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
    if (this.passwordChanged) return 'Your password is changed. Sign in again with the new one.';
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
    const again = this.firstPage();
    this.firstPage.set(null);
    this.error.set('');
    this.notice.set('');
    // Signed in here already, and nothing typed since: only the page is missing, so no second sign-in.
    const signedIn = !!this.access.signedIn(),
      pageOnly = signedIn && !this.typed;
    if (pageOnly && again) return again();
    this.checking.set(true);
    try {
      if (!pageOnly) {
        if (signedIn) this.access.signOut();
        this.typed = false;
        await this.access.signInWithPassword(identifier, password);
      }
      await this.openPortal();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PASSWORD_CHANGE_REQUIRED') return this.oneTime.set({ identifier, password });
      // Signed in, but the first page didn't come: `unopened` says so once the portal doesn't answer either.
      if (!isStaleBuildError(e)) this.error.set(describeError(e));
    } finally {
      this.checking.set(false);
    }
  }
  /** Their own password is saved, and then they are signed in with it. */
  protected readonly saveOwn = async (next: string) => {
    const was = this.oneTime()!;
    await this.passwords.change(was.password, next);
    try {
      await this.access.signInWithPassword(was.identifier, next);
    } catch {
      this.startOver('Your password is saved. Sign in with it.');
      return;
    }
    await this.openPortal();
  };
  protected startOver(notice = '') {
    this.access.signOut();
    this.oneTime.set(null);
    this.showPw.set(false);
    this.notice.set(notice);
  }
  protected edited() {
    this.typed = true;
    this.error.set('');
  }
  /** Nothing of this person stays for the next one: not the sign-in, the password, or the page they asked for. */
  protected signOut(password: HTMLInputElement) {
    this.access.signOut();
    this.firstPage.set(null);
    this.error.set('');
    this.next = '';
    password.value = '';
    this.showPw.set(false);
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
    void this.openPortal();
  }

  /** The page they asked for, or their first page when there is none or they can't open it. */
  private async openPortal() {
    if (!this.next || (this.before && this.before !== this.access.signedIn()?.id)) return this.router.navigateByUrl('/');
    const moved = await this.router.navigateByUrl(this.next);
    if (moved && !/^\/(no-access|not-found)(?![\w-])/.test(this.router.url)) return true;
    return this.router.navigateByUrl('/', { replaceUrl: true });
  }
}
