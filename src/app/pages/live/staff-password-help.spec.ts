import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../../core/api-client';
import type { StaffAccount } from '../../core/staff-accounts';
import { Toasts } from '../../core/toast';
import { until } from '../../../testing/until';
import { StaffPasswordHelp } from './staff-password-help';

const account = (over: Partial<StaffAccount> = {}): StaffAccount =>
  ({
    id: 'u-2',
    person_id: 'mswdo2',
    name: 'MSWDO Staff 2',
    email: 'mswdo2@example.test',
    super_admin: false,
    disabled_at: null,
    ...over,
  }) as StaffAccount;
const ONCE = { password: 'Kabc-2345-defg', expires_at: '2026-12-27T01:00:00.000Z' };

async function mount(
  methods: object | Error,
  post = vi.fn(async (url: string) => (url.endsWith('link') ? { ...ONCE, sent_to: 'ms•••@example.test' } : ONCE)),
  user = account(),
) {
  const get = vi.fn(async () => {
    if (methods instanceof Error) throw methods;
    return methods;
  });
  TestBed.configureTestingModule({ imports: [StaffPasswordHelp], providers: [{ provide: ApiClient, useValue: { get, post } }] });
  const fixture = TestBed.createComponent(StaffPasswordHelp);
  fixture.componentRef.setInput('user', user);
  const tick = () => fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === label);
  const press = (label: string) => {
    button(label)!.click();
    tick();
  };
  await until(() => !text().includes('Reading…'), tick);
  return { fixture, tick, text, button, press, post, get };
}
const BOTH = { password_change: true, password_reset: true, staff_password_link: true };

afterEach(() => TestBed.resetTestingModule());

describe('helping a staff member who can’t sign in', () => {
  it('a server that can’t do it yet says who can, without a button', async () => {
    const t = await mount({ password_change: true });
    expect(t.text()).toContain("Forgot their password? It can't be reset here yet. The system administrator can do it.");
    expect(t.button('Give a one-time password')).toBeUndefined();
  });

  it('emails a link and says where it went and until when it works', async () => {
    const t = await mount(BOTH);
    t.press('Email a password link');
    await until(() => t.text().includes('Link sent to'), t.tick);
    expect(t.post).toHaveBeenCalledExactlyOnceWith('/staff/users/u-2/password-link', {});
    expect(t.text()).toContain('Link sent to ms•••@example.test. It works until 27 Dec 2026');
    expect(TestBed.inject(Toasts).list()[0].text).toContain('Link sent to ms•••@example.test.');
  });

  it('a link that goes out while another person is opened is said in the corner only (29 Dec 2026)', async () => {
    let send!: (r: object) => void;
    const post = vi.fn(() => new Promise((r) => (send = r))) as never;
    const t = await mount(BOTH, post);
    t.press('Email a password link');
    t.fixture.componentRef.setInput('user', account({ id: 'u-3', name: 'MSWDO Staff 3' }));
    t.tick();
    send({ ...ONCE, sent_to: 'ms•••@example.test' });
    await until(() => TestBed.inject(Toasts).list().length === 1, t.tick);
    expect(t.text()).not.toContain('Link sent to');
  });

  it('closed while it works: the corner says that the password can’t be read any more, or why nothing was sent (30 Dec 2026)', async () => {
    let send!: (r: object) => void, stop!: (e: unknown) => void;
    const post = vi.fn(() => new Promise((yes, no) => ([send, stop] = [yes, no]))) as never;
    const said = () =>
      TestBed.inject(Toasts)
        .list()
        .map((x) => x.text);
    const t = await mount(BOTH, post);
    t.press('Give a one-time password');
    t.press('Give it');
    t.fixture.destroy();
    send(ONCE);
    await until(() => said().length === 1);
    expect(said()[0]).toBe(
      'A one-time password was made for MSWDO Staff 2, but this was closed before you could read it. Open MSWDO Staff 2 again and make a new one.',
    );
    TestBed.resetTestingModule();
    const u = await mount(BOTH, post);
    u.press('Email a password link');
    u.fixture.destroy();
    stop(new ApiError(0, 'NETWORK', ''));
    await until(() => said().length === 1);
    expect(said()[0]).toBe('For MSWDO Staff 2: No answer came back. Try again: a newer link or password always replaces the one before.');
  });

  it('asks first, shows the one-time password once, and forgets it with the next person', async () => {
    const t = await mount({ ...BOTH, staff_password_link: false });
    expect(t.button('Email a password link')).toBeUndefined();
    t.press('Give a one-time password');
    expect(t.post).not.toHaveBeenCalled();
    expect(t.text()).toContain('MSWDO Staff 2 is signed out everywhere, and the password they have now stops working.');
    t.press('Give it');
    await until(() => t.text().includes(ONCE.password), t.tick);
    expect(t.text()).toContain('Read it out to MSWDO Staff 2 now. It isn’t shown again.');
    // The corner says that it was made, never the password itself.
    const corner = TestBed.inject(Toasts).list()[0].text;
    expect(corner).toContain('One-time password made for MSWDO Staff 2.');
    expect(corner).not.toContain(ONCE.password);
    t.fixture.componentRef.setInput('user', account({ id: 'u-3', name: 'MSWDO Staff 3' }));
    t.tick();
    expect(t.text()).not.toContain(ONCE.password);
  });

  it('another Super Admin only ever gets a link', async () => {
    const t = await mount(BOTH, undefined, account({ super_admin: true }));
    expect(t.button('Give a one-time password')).toBeUndefined();
    expect(t.button('Email a password link')).toBeTruthy();
  });

  it('says what went wrong, and a lost answer can simply be tried again', async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'NO_MAILBOX', 'server words'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'gone'));
    const t = await mount(BOTH, post);
    t.press('Email a password link');
    await until(() => t.text().includes('can’t receive messages'), t.tick);
    t.press('Email a password link');
    await until(() => t.text().includes('No answer came back. Try again'), t.tick);
  });

  it('a server that did not answer can be asked again', async () => {
    const t = await mount(new ApiError(0, 'NETWORK', 'gone'));
    await until(() => !!t.button('Try again'), t.tick);
    t.get.mockResolvedValue(BOTH);
    t.press('Try again');
    await until(() => !!t.button('Email a password link'), t.tick);
  });
});
