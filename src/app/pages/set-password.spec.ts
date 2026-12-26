import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService } from '../core/access';
import { ApiClient, ApiError } from '../core/api-client';
import { until } from '../../testing/until';
import { SetPasswordPage } from './set-password';

const NEW = 'Sample-New1';
async function mount(address: string, post = vi.fn().mockResolvedValue({ changed: true, account: 'staff' }), signedIn = false) {
  const access = { signedIn: signal(signedIn ? { id: 'someone' } : null), signOut: vi.fn() };
  TestBed.configureTestingModule({
    imports: [SetPasswordPage],
    providers: [provideRouter([]), { provide: AccessService, useValue: access }, { provide: ApiClient, useValue: { get: vi.fn(), post } }],
  });
  const location = TestBed.inject(Location);
  location.go(address);
  const fixture = TestBed.createComponent(SetPasswordPage);
  const tick = () => fixture.detectChanges();
  tick();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const send = (next: string, again = next) => {
    for (const [id, v] of Object.entries({ next, again })) {
      const box = el.querySelector<HTMLInputElement>('#np-' + id)!;
      box.value = v;
      box.dispatchEvent(new Event('input'));
    }
    tick();
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    tick();
  };
  return { el, tick, text, send, post, location, access };
}
afterEach(() => TestBed.resetTestingModule());

describe('the link in a staff member’s email', () => {
  it('takes the secret part out of the address, saves the password and leads to Sign in', async () => {
    const t = await mount('/set-password#t=abc.def.ghi', undefined, true);
    expect(t.location.path(true)).toBe('/set-password');
    t.send(NEW);
    await until(() => t.text().includes('Your password is saved.'), t.tick);
    expect(t.post).toHaveBeenCalledExactlyOnceWith(
      '/auth/password-reset',
      { reset_token: 'abc.def.ghi', new_password: NEW },
      { anonymous: true },
    );
    // Whoever was signed in on this computer is signed out.
    expect(t.access.signOut).toHaveBeenCalledOnce();
    expect(t.el.querySelector('a')!.getAttribute('href')).toBe('/sign-in');
  });

  it('checks the rule and both boxes before it sends anything', async () => {
    const t = await mount('/set-password#t=abc');
    t.send('short');
    expect(t.text()).toContain('The new password does not meet the rule above.');
    t.send(NEW, 'Sample-New2');
    expect(t.text()).toContain('The two passwords are not the same.');
    expect(t.post).not.toHaveBeenCalled();
  });

  it('an old or used link, and one cut off by the mail program, say what to do', async () => {
    const old = await mount('/set-password#t=abc', vi.fn().mockRejectedValue(new ApiError(400, 'RESET_EXPIRED', 'server words')));
    old.send(NEW);
    await until(() => old.text().includes('made more than 24 hours ago. Ask the Super Admin for a new one.'), old.tick);
    TestBed.resetTestingModule();
    const cut = await mount('/set-password');
    expect(cut.text()).toContain('This link is not complete.');
    expect(cut.el.querySelector('form')).toBeNull();
  });
});
