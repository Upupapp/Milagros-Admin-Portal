import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AccessService } from '../core/access';
import { ApiClient, ApiError, describeError } from '../core/api-client';
import { StaffPassword } from '../core/staff-password';
import { FIRST_PAGE_FAILED } from '../core/stale-build';
import { until } from '../../testing/until';
import { CALM_MS, INTRO_KEY, INTRO_MS, SignIn } from './sign-in';

interface Mount {
  provider?: string;
  mode?: 'api' | 'local';
  ended?: string | null;
  signInWithPassword?: (identifier: string, password: string) => Promise<void>;
}

/** Mounts the sign-in page. sessionStorage is cleared first unless `keep`, so the intro plays. */
async function mount(o: Mount = {}, keep = false) {
  if (!keep) sessionStorage.clear();
  const provider = o.provider ?? 'firebase';
  const get =
    provider === 'unavailable'
      ? vi.fn().mockRejectedValue(new Error('offline'))
      : vi.fn().mockResolvedValue({ provider, dev_accounts: { items: [{ kind: 'staff', email: 'synthetic@example.com' }] } });
  const endedSet = vi.fn(),
    me = signal<{ id: string } | null>(null);
  const access = {
    signedIn: me,
    signOut: vi.fn(() => me.set(null)),
    mode: o.mode ?? 'api',
    endedReason: Object.assign(() => o.ended ?? null, { set: endedSet }),
    signInWithPassword: vi.fn(o.signInWithPassword ?? (() => Promise.resolve())),
    signIn: vi.fn(),
    all: () => [{ id: 'mswdo2', name: 'MSWDO Staff 2', role: 'MSWDO Staff', superAdmin: false, scope: 'lgu', tabs: { tulong: {} } }],
  };
  TestBed.configureTestingModule({
    imports: [SignIn],
    providers: [provideRouter([]), { provide: AccessService, useValue: access }, { provide: ApiClient, useValue: { get } }],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(SignIn);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const type = (sel: string, value: string) => {
    const input = $<HTMLInputElement>(sel)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const submit = async () => {
    $<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const playing = () => root.classList.contains('intro');
  return { fixture, root, $, type, submit, playing, get, access, me, endedSet, navigate };
}

/** Answers the page's media queries: reduced motion, and a desktop with a mouse. */
function media(on: { reduced?: boolean; desktop?: boolean }) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('reduced-motion') ? !!on.reduced : q.includes('pointer: fine') ? !!on.desktop : false,
  }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

describe('connected sign-in copy', () => {
  for (const provider of ['firebase', 'mock', 'unavailable'])
    it(provider + ' shows only known sign-in capabilities', async () => {
      const { root, get, fixture } = await mount({ provider });
      expect(get).toHaveBeenCalledWith('/auth/methods', { anonymous: true });
      expect(root.textContent).not.toContain('Reset sample data');
      expect(root.textContent).not.toContain('Records on the pages are still sample');
      expect(root.textContent).toContain(provider === 'mock' ? 'Email or mobile number' : 'Staff email');
      expect(root.textContent?.includes('synthetic@example.com')).toBe(provider === 'mock');
      // The demo accounts are a quiet note under the card, only when the server lists some.
      expect(!!root.querySelector('details.dev')).toBe(provider === 'mock');
      fixture.destroy();
    });
});

describe('the welcome intro', () => {
  it('plays on the first visit, with the form in the page and usable from the start', async () => {
    const { root, $, type, submit, playing, access } = await mount();
    expect(playing()).toBe(true);
    expect(sessionStorage.getItem(INTRO_KEY)).toBe('1');
    // Decorative and out of the way: hidden from screen readers, and only the Skip button can take focus.
    const welcome = $('app-sign-in-welcome')!;
    expect(welcome.getAttribute('aria-hidden')).toBe('true');
    expect(welcome.querySelector('.welcome')).not.toBeNull();
    expect(welcome.querySelector('.sweep')).not.toBeNull();
    expect(welcome.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0);
    expect($('.skip')!.textContent!.trim()).toBe('Skip intro');
    expect(root.firstElementChild).toBe($('.skip'));
    // The form is there and works while the intro plays.
    expect($<HTMLInputElement>('#signin-id')!.readOnly).toBe(false);
    expect($<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false);
    type('#signin-id', 'staff@example.test');
    type('#signin-pw', 'secret');
    await submit();
    expect(access.signInWithPassword).toHaveBeenCalledWith('staff@example.test', 'secret');
  });

  it('plays once a browser session: a later visit opens the page directly', async () => {
    const first = await mount();
    expect(first.playing()).toBe(true);
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const again = await mount({}, true);
    expect(again.playing()).toBe(false);
    expect(again.root.classList.contains('calm')).toBe(false);
    expect(again.$('.skip')).toBeNull();
    expect(again.$('app-sign-in-welcome')).toBeNull();
    expect(again.$('#signin-id')).not.toBeNull();
  });

  it('Skip intro ends it', async () => {
    const { fixture, $, playing } = await mount();
    $('.skip')!.click();
    fixture.detectChanges();
    expect(playing()).toBe(false);
    expect($('.skip')).toBeNull();
    expect($('app-sign-in-welcome')).toBeNull();
  });

  it('Escape ends it', async () => {
    const { fixture, $, playing } = await mount();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(playing()).toBe(false);
    expect($('app-sign-in-welcome')).toBeNull();
  });

  it('ends by itself after its timeline, even if no animation ever runs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { fixture, playing } = await mount();
    expect(playing()).toBe(true);
    vi.advanceTimersByTime(INTRO_MS - 1);
    fixture.detectChanges();
    expect(playing()).toBe(true);
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(playing()).toBe(false);
  });

  it('with reduced motion there is no intro, only a short fade', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    media({ reduced: true });
    const { fixture, root, $, playing } = await mount();
    expect(playing()).toBe(false);
    expect($('.skip')).toBeNull();
    expect($('app-sign-in-welcome')).toBeNull();
    expect(root.classList.contains('calm')).toBe(true);
    vi.advanceTimersByTime(CALM_MS);
    fixture.detectChanges();
    expect(root.classList.contains('calm')).toBe(false);
  });

  it('when storage is blocked, the page opens directly and signs in as usual', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { type, submit, playing, access } = await mount({}, true);
    expect(playing()).toBe(false);
    type('#signin-id', 'staff@example.test');
    type('#signin-pw', 'secret');
    await submit();
    expect(access.signInWithPassword).toHaveBeenCalledWith('staff@example.test', 'secret');
  });

  it('on a desktop the first field takes focus when it ends; on touch nothing does', async () => {
    media({ desktop: true });
    const desk = await mount();
    desk.$('.skip')!.click();
    desk.fixture.detectChanges();
    expect(document.activeElement).toBe(desk.$('#signin-id'));
    desk.fixture.destroy();
    TestBed.resetTestingModule();

    media({ desktop: false });
    const touch = await mount();
    touch.$('.skip')!.click();
    touch.fixture.detectChanges();
    expect(touch.playing()).toBe(false);
    expect(document.activeElement).not.toBe(touch.$('#signin-id'));
  });

  it('moving into the form ends the intro and leaves focus where it went', async () => {
    media({ desktop: true });
    const { fixture, $, playing } = await mount();
    $<HTMLInputElement>('#signin-pw')!.focus();
    fixture.detectChanges();
    expect(playing()).toBe(false);
    expect(document.activeElement).toBe($('#signin-pw'));
  });
});

describe('signing in (API build)', () => {
  it('asks for both fields before calling the API', async () => {
    const { fixture, $, type, submit, access } = await mount();
    type('#signin-id', '  ');
    await submit();
    expect(access.signInWithPassword).not.toHaveBeenCalled();
    expect($('.note.bad')!.textContent).toContain('Enter your email or mobile number and your password.');
    // Typing again clears the message.
    type('#signin-id', 'staff@example.test');
    fixture.detectChanges();
    expect($('.note.bad')).toBeNull();
    await submit();
    expect(access.signInWithPassword).not.toHaveBeenCalled();
  });

  it('says who to ask about a forgotten password (dash-21)', async () => {
    const { root } = await mount();
    expect(root.textContent).toContain('Forgot your password? Ask the Super Admin for help.');
  });

  it('a one-time password leads to choosing their own, and then they are in (26 Dec 2026)', async () => {
    const signIn = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'server words'))
      .mockResolvedValue(undefined);
    const { fixture, root, type, submit, navigate } = await mount({ signInWithPassword: signIn });
    const change = vi
      .spyOn(TestBed.inject(StaffPassword), 'change')
      .mockResolvedValue({ changed: true, sessions_ended: 0, session_kept: true });
    const tick = () => fixture.detectChanges();
    type('#signin-id', 'staff@example.test');
    type('#signin-pw', 'Kabc-2345-defg');
    await submit();
    await until(() => root.textContent!.includes('Choose your own password'), tick);
    const send = () => root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    type('#np-next', 'Kabc-2345-defg');
    type('#np-again', 'Kabc-2345-defg');
    send();
    tick();
    expect(root.textContent).toContain('Choose a password that is different from the one-time password.');
    type('#np-next', 'Sample-New1');
    type('#np-again', 'Sample-New1');
    send();
    await until(() => navigate.mock.calls.length > 0, tick);
    expect(change).toHaveBeenCalledExactlyOnceWith('Kabc-2345-defg', 'Sample-New1');
    expect(signIn).toHaveBeenLastCalledWith('staff@example.test', 'Sample-New1');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('is busy while the API answers, then opens the portal', async () => {
    let answer!: () => void;
    const { fixture, $, type, submit, access, navigate } = await mount({
      signInWithPassword: () => new Promise<void>((r) => (answer = r)),
    });
    type('#signin-id', 'staff@example.test');
    type('#signin-pw', 'secret');
    await submit();
    expect(access.signInWithPassword).toHaveBeenCalledTimes(1);
    const button = $<HTMLButtonElement>('button[type=submit]')!;
    expect(button.textContent!.trim()).toBe('Signing in…');
    expect(button.disabled).toBe(true);
    expect($<HTMLInputElement>('#signin-id')!.readOnly).toBe(true);
    expect($<HTMLInputElement>('#signin-pw')!.readOnly).toBe(true);
    // A second submit while busy sends nothing.
    await submit();
    expect(access.signInWithPassword).toHaveBeenCalledTimes(1);
    answer();
    await until(
      () => !button.disabled,
      () => fixture.detectChanges(),
    );
    expect(navigate).toHaveBeenCalledWith('/');
    expect(button.textContent!.trim()).toBe('Sign in');
    expect(button.disabled).toBe(false);
  });

  it('shows the error the API gives, in plain words', async () => {
    const err = new ApiError(401, 'INVALID_CREDENTIALS', 'server words');
    const { $, type, submit, navigate } = await mount({ signInWithPassword: () => Promise.reject(err) });
    type('#signin-id', 'staff@example.test');
    type('#signin-pw', 'wrong');
    await submit();
    const alert = $('.note.bad')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent!.trim()).toBe(describeError(err));
    expect(navigate).not.toHaveBeenCalled();
  });

  /** Signed in on a weak connection: the first page's file didn't come, nor an answer from the portal (stale-build.ts). */
  async function unopened() {
    const m = await mount(),
      again = vi.fn(),
      failed = TestBed.inject(FIRST_PAGE_FAILED);
    m.access.signInWithPassword.mockImplementation(async () => m.me.set({ id: 'staff' }));
    m.navigate.mockImplementation(async () => {
      failed.set(again);
      throw new TypeError('Failed to fetch dynamically imported module: https://portal/chunk-A.js');
    });
    m.type('#signin-id', 'staff@example.test');
    m.type('#signin-pw', 'secret');
    await m.submit();
    const said = () => {
      m.fixture.detectChanges();
      return m.$('.note.bad')?.textContent?.trim() ?? '';
    };
    await until(() => !!said());
    const signOut = () => Array.from(m.root.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Sign out');
    return { ...m, again, failed, said, signOut };
  }
  const NOT_OPENED = "You're signed in, but the first page couldn't load. Check your connection, then press Sign in again.";

  it('says so when the first page doesn’t come on a weak connection; Sign in again asks for the page, not a second sign-in', async () => {
    const { submit, access, again, failed, said } = await unopened();
    expect(said()).toBe(NOT_OPENED);
    await submit();
    expect(again).toHaveBeenCalledTimes(1);
    expect(access.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(said()).toBe('');
    // Still no answer.
    failed.set(again);
    expect(said()).toBe(NOT_OPENED);
  });

  it('that card has Sign out, for a shared computer: nothing of the person stays', async () => {
    const { access, $, said, signOut } = await unopened();
    expect(signOut()!.type).toBe('button');
    signOut()!.click();
    expect(access.signOut).toHaveBeenCalledTimes(1);
    expect(said()).toBe('');
    expect(signOut()).toBeUndefined();
    expect($<HTMLInputElement>('#signin-pw')!.value).toBe('');
  });

  it('another person who signs in on that card gets their own sign-in, never the last one’s', async () => {
    const { type, submit, access, again } = await unopened();
    type('#signin-id', 'other@example.test');
    type('#signin-pw', 'other secret');
    await submit();
    expect(access.signOut).toHaveBeenCalledTimes(1);
    expect(access.signInWithPassword).toHaveBeenLastCalledWith('other@example.test', 'other secret');
    expect(again).not.toHaveBeenCalled();
  });

  it('says once why the last session ended', async () => {
    const { $, endedSet } = await mount({ ended: 'SESSION_EXPIRED' });
    expect($('.note.warn')!.textContent!.trim()).toBe(describeError(new ApiError(401, 'SESSION_EXPIRED', '')));
    expect(endedSet).toHaveBeenCalledWith(null);
  });

  it('Show and Hide the password', async () => {
    const { fixture, $ } = await mount();
    const eye = $<HTMLButtonElement>('.eye')!;
    expect(eye.getAttribute('aria-pressed')).toBe('false');
    expect($<HTMLInputElement>('#signin-pw')!.type).toBe('password');
    eye.click();
    fixture.detectChanges();
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    expect(eye.textContent!.trim()).toBe('Hide');
    expect($<HTMLInputElement>('#signin-pw')!.type).toBe('text');
  });
});

describe('the sample-data build', () => {
  it('lists the sample accounts, keeps Reset sample data, and plays the same intro', async () => {
    const { fixture, root, $, playing, access } = await mount({ mode: 'local' });
    expect(playing()).toBe(true);
    expect($('form')).toBeNull();
    expect(root.textContent).toContain('Reset sample data');
    $('.acct')!.click();
    fixture.detectChanges();
    expect(access.signIn).toHaveBeenCalledWith('mswdo2');
  });
});
