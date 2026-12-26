import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessService } from '../../core/access';
import { ApiClient, ApiError } from '../../core/api-client';
import { meetsPasswordRule } from '../../core/staff-password';
import { until } from '../../../testing/until';
import { ChangePasswordPage } from './change-password';

const OLD = 'Sample-Old1',
  NEW = 'Sample-New1';

async function mount(o: { post?: ReturnType<typeof vi.fn>; get?: ReturnType<typeof vi.fn> } = {}) {
  const post = o.post ?? vi.fn().mockResolvedValue({ changed: true, sessions_ended: 0, session_kept: true });
  const get = o.get ?? vi.fn().mockResolvedValue({ provider: 'mock', password_change: true });
  TestBed.configureTestingModule({
    imports: [ChangePasswordPage],
    providers: [
      provideRouter([]),
      { provide: AccessService, useValue: { mode: 'api', viewingAs: signal(false), signedIn: signal({ id: 'mswdo2' }) } },
      { provide: ApiClient, useValue: { get, post } },
    ],
  });
  const fixture = TestBed.createComponent(ChangePasswordPage);
  const tick = () => fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  await until(() => !text().includes('Loading'), tick);
  const box = (id: string) => el.querySelector<HTMLInputElement>('#cp-' + id)!;
  const fill = (current: string, next: string, again = next) => {
    for (const [id, v] of Object.entries({ current, next, again })) {
      box(id).value = v;
      box(id).dispatchEvent(new Event('input'));
    }
    tick();
  };
  const send = async () => {
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    tick();
    await until(() => !text().includes('Changing…'), tick);
  };
  const wrong = (id: string) => el.querySelector('#cp-' + id + '-e')?.textContent ?? null;
  return { el, tick, text, box, fill, send, wrong, post, get };
}

afterEach(() => {
  vi.restoreAllMocks();
  TestBed.resetTestingModule();
});

describe('Change password (W11)', () => {
  it('checks the rule the way the server does', () => {
    for (const ok of ['Sample-Pass1', 'Ñandú-123', 'Aa1!'.repeat(32)]) expect(meetsPasswordRule(ok), ok).toBe(true);
    for (const no of ['Aa1!aaa', 'sample-pass1', 'SAMPLE-PASS1', 'Sample-Pass', 'SamplePass1', 'Sample Pass1', 'Aa1!'.repeat(32) + 'a'])
      expect(meetsPasswordRule(no), no).toBe(false);
  });

  it('says the rule first, and asks for the browser’s own saved passwords in the right boxes', async () => {
    const t = await mount();
    expect(t.text()).toContain('Your new password needs 8 to 128 characters, with at least one capital letter');
    expect(t.text()).toContain('Other places where you are signed in will be signed out. You stay signed in here.');
    expect(['current', 'next', 'again'].map((id) => t.box(id).getAttribute('autocomplete'))).toEqual([
      'current-password',
      'new-password',
      'new-password',
    ]);
    expect(['current', 'next', 'again'].map((id) => t.box(id).type)).toEqual(['password', 'password', 'password']);
    const show = t.el.querySelector<HTMLButtonElement>('[aria-label="Show new password"]')!;
    show.click();
    t.tick();
    expect(['current', 'next', 'again'].map((id) => t.box(id).type)).toEqual(['password', 'text', 'password']);
    expect(show.textContent).toBe('Hide');
  });

  it('names what is wrong under each box, and sends nothing', async () => {
    const t = await mount();
    document.body.append(t.el);
    t.fill('', 'short', 'other');
    await t.send();
    expect(t.wrong('current')).toBe('Enter your current password.');
    expect(t.wrong('next')).toBe('The new password does not meet the rule above.');
    expect(t.wrong('again')).toBe('The two new passwords are not the same.');
    expect(t.box('next').getAttribute('aria-describedby')).toBe('cp-rule cp-next-e');
    expect(document.activeElement).toBe(t.box('current'));
    t.fill(OLD, OLD);
    expect(t.wrong('current')).toBeNull();
    await t.send();
    expect(t.wrong('next')).toBe('Choose a password that is different from the current one.');
    expect(t.post).not.toHaveBeenCalled();
  });

  for (const [n, said] of [
    [0, 'Your password is changed.'],
    [1, 'Your password is changed. You were signed out in 1 other place.'],
    [3, 'Your password is changed. You were signed out in 3 other places.'],
  ] as const)
    it(`empties the boxes and says it is done (${n} other places)`, async () => {
      const t = await mount({ post: vi.fn().mockResolvedValue({ changed: true, sessions_ended: n, session_kept: true }) });
      t.fill(OLD, NEW);
      await t.send();
      expect(t.post).toHaveBeenCalledWith('/staff/me/password', { current_password: OLD, new_password: NEW });
      expect(t.el.querySelector('.note.ok')!.textContent).toBe(said);
      expect(['current', 'next', 'again'].map((id) => t.box(id).value)).toEqual(['', '', '']);
    });

  it('puts what the server refuses under the box it is about, and keeps what was typed', async () => {
    const post = vi.fn();
    const t = await mount({ post });
    for (const [err, id, said] of [
      [new ApiError(400, 'CURRENT_PASSWORD_WRONG', ''), 'current', 'The current password is not right.'],
      [new ApiError(400, 'PASSWORD_SAME', ''), 'next', 'Choose a password that is different from the current one.'],
      [
        new ApiError(400, 'VALIDATION_FAILED', '', [{ path: '/new_password', message: 'x' }]),
        'next',
        'This new password is not accepted. Choose a stronger one.',
      ],
    ] as const) {
      post.mockRejectedValueOnce(err);
      t.fill(OLD, NEW);
      await t.send();
      expect(t.wrong(id)).toBe(said);
      expect(t.box('next').value).toBe(NEW);
    }
    post.mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', '', undefined, 30));
    await t.send();
    expect(t.text()).toContain('Too many tries. Wait 30 seconds and try again.');
    post.mockRejectedValueOnce(new ApiError(0, 'NETWORK', ''));
    await t.send();
    expect(t.text()).toContain('your password may or may not be changed');
  });

  it('is not available when the server answers 501', async () => {
    const t = await mount({ post: vi.fn().mockRejectedValue(new ApiError(501, 'NOT_SUPPORTED', '')) });
    t.fill(OLD, NEW);
    await t.send();
    expect(t.text()).toContain('Changing your password is not available here.');
    expect(t.el.querySelector('form')).toBeNull();
  });

  it('offers Try again when the server could not be asked', async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', ''))
      .mockResolvedValue({ password_change: true });
    const t = await mount({ get });
    await until(() => !!t.el.querySelector('.note.bad'), t.tick);
    t.el.querySelector<HTMLButtonElement>('.note.bad button')!.click();
    await until(() => !!t.el.querySelector('form'), t.tick);
  });
});
