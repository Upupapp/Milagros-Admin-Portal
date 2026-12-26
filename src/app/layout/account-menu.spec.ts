import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';
import { StaffPassword } from '../core/staff-password';
import { fakeBackend } from '../../testing/fake-api';
import { until } from '../../testing/until';

/** W11: Change password behind the name in the top bar. */
describe('the account menu', () => {
  let api: ReturnType<typeof fakeBackend>;
  afterEach(() => {
    api?.restore();
    localStorage.clear();
    sessionStorage.clear();
  });

  /** `offered`: what the server says in GET /auth/methods (undefined: an older server that does not say). */
  async function open(offered: boolean | undefined, who = 'mswdo2', url = '/dashboard/my-work-queue') {
    api = fakeBackend();
    api.on((c) =>
      c.path === '/auth/methods'
        ? { status: 200, body: { provider: 'mock', password: true, ...(offered === undefined ? {} : { password_change: offered }) } }
        : undefined,
    );
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService);
    await access.signInWithPassword(who + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const tick = () => harness.detectChanges();
    await until(() => api.calls.some((c) => c.path === '/auth/methods'), tick);
    const body = document.body;
    const $ = <T extends HTMLElement = HTMLElement>(sel: string) => body.querySelector<T>('header.top ' + sel);
    return { access, tick, $, router: TestBed.inject(Router) };
  }

  it('opens from the name, and leads to the page', async () => {
    const { access, tick, $, router } = await open(true);
    await until(() => !!$('.me button') && !!TestBed.inject(StaffPassword).offered(), tick);
    const button = $<HTMLButtonElement>('.me button')!;
    expect(button.textContent).toContain('Your account');
    // One link, so no "menu" for a screen reader, which would promise the arrow keys (B23, 26 Dec 2026).
    expect(button.hasAttribute('aria-haspopup')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    tick();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect($('.pop')!.textContent).toContain(access.current().name);
    expect($('[role=menu], [role=menuitem]')).toBeNull();
    expect($('.pop')!.id).toBe(button.getAttribute('aria-controls'));
    const item = $('.pop a')!;
    expect(item.textContent!.trim()).toBe('Change password');
    expect(Array.from($('.pop')!.querySelectorAll('a')).map((a) => a.textContent!.trim())).toEqual([
      'Change password',
      'What each status means',
    ]);
    expect(document.activeElement).toBe(item);
    item.click();
    await until(() => router.url === '/account/password', tick);
    expect($('.pop')).toBeNull();
    expect(document.body.querySelector('main h1')!.textContent).toBe('Change password');
    // Sign out stays its own button.
    expect(Array.from(document.body.querySelectorAll('header.top > .btn')).map((b) => b.textContent!.trim())).toEqual(['Sign out']);
  });

  it('closes with Escape or a click elsewhere, and the focus goes back to the name', async () => {
    const { tick, $ } = await open(true);
    await until(() => !!$('.me button'), tick);
    const button = $<HTMLButtonElement>('.me button')!;
    for (const close of [
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
      () => document.body.querySelector<HTMLElement>('main')!.click(),
    ]) {
      button.click();
      tick();
      expect($('.pop')).not.toBeNull();
      close();
      tick();
      expect($('.pop')).toBeNull();
      expect(document.activeElement).toBe(button);
    }
  });

  for (const offered of [false, undefined])
    it(`has only the guide to the statuses when the server ${offered === false ? 'offers no password change' : 'is an older one'}`, async () => {
      const { access, tick, $ } = await open(offered, 'mswdo2', '/account/password');
      await until(() => !!document.body.querySelector('main')?.textContent?.includes('not available here'), tick);
      expect($('.me b')!.textContent).toBe(access.current().name);
      $<HTMLButtonElement>('.me button')!.click();
      tick();
      expect(Array.from($('.pop')!.querySelectorAll('a')).map((a) => a.textContent!.trim())).toEqual(['What each status means']);
      expect(document.body.querySelector('main')!.textContent).toContain('Changing your password is not available here.');
      expect(document.body.querySelector('main input')).toBeNull();
    });

  it('26 Dec 2026: staff without Settings read what each status means, from their own menu', async () => {
    const { tick, $, router, access } = await open(true);
    expect(access.current().tabs['settings']).toBeUndefined();
    await until(() => !!$('.me button'), tick);
    $<HTMLButtonElement>('.me button')!.click();
    tick();
    Array.from($('.pop')!.querySelectorAll('a'))
      .find((a) => a.textContent!.includes('What each status means'))!
      .click();
    await until(() => router.url.startsWith('/account/status-labels'), tick);
    await until(() => !!document.body.querySelector('main table'), tick);
    expect(document.body.querySelector('main h1')!.textContent).toBe('Status labels');
    expect(document.body.querySelector('main button.info')).not.toBeNull();
  });

  it('offers no password change while viewing the portal as someone else, and the page offers no form', async () => {
    const { access, tick, $ } = await open(true, 'sa', '/account/password');
    await until(() => !!$('.me button') && !!document.body.querySelector('main form'), tick);
    await access.viewAs('mswdo2');
    tick();
    $<HTMLButtonElement>('.me button')!.click();
    tick();
    expect($('.pop')!.textContent).not.toContain('Change password');
    expect(document.body.querySelector('main form')).toBeNull();
    expect(document.body.querySelector('main')!.textContent).toContain('You can change only your own password.');
  });

  it('signs in again with the new password when this sign-in ended too', async () => {
    const { access, tick, router } = await open(true, 'mswdo2', '/account/password');
    api.on((c) =>
      c.path === '/staff/me/password' ? { status: 200, body: { changed: true, sessions_ended: 1, session_kept: false } } : undefined,
    );
    const main = () => document.body.querySelector('main')!;
    await until(() => !!main().querySelector('form'), tick);
    for (const [id, value] of [
      ['current', 'Sample-Old1'],
      ['next', 'Sample-New1'],
      ['again', 'Sample-New1'],
    ]) {
      const box = main().querySelector<HTMLInputElement>('#cp-' + id)!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
    }
    main().querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await until(() => router.url === '/sign-in' && !!document.body.querySelector('.signin .note'), tick);
    expect(access.signedIn()).toBeNull();
    expect(document.body.querySelector('.signin .note')!.textContent).toBe('Your password is changed. Sign in again with the new one.');
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain('Sample-New1');
    expect(JSON.stringify(history.state ?? {})).not.toContain('Sample-New1');
  });
});
