import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { envelope, fakeBackend } from '../../testing/fake-api';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';
import { API_CONFIG } from '../core/api-config';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The menu and the bar above the page, as a walk through the Administration pages found them (26 Dec 2026). */
describe('the side menu and the bar above the page', () => {
  let api: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    api = fakeBackend();
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  async function open(url: string, as = 'sa') {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: api.base } }],
    });
    const access = TestBed.inject(AccessService),
      router = TestBed.inject(Router);
    await access.signInWithPassword(as + '@milagros-admin.test', 'demo');
    const harness = await RouterTestingHarness.create();
    const go = async (to: string) => {
      await harness.navigateByUrl(to);
      harness.detectChanges();
    };
    await go(url);
    const body = document.body;
    /** The heading of a group of the menu. */
    const group = (name: string) => [...body.querySelectorAll<HTMLButtonElement>('nav.side .cluster-head')].find((b) => text(b) === name)!;
    return {
      access,
      router,
      go,
      body,
      group,
      isOpen: (name: string) => group(name).getAttribute('aria-expanded') === 'true',
      fold: (name: string) => {
        group(name).click();
        harness.detectChanges();
      },
      /** What a screen reader calls "current" in the menu. */
      marks: () => [...body.querySelectorAll('nav.side [aria-current]')].map((a) => text(a) + ': ' + a.getAttribute('aria-current')),
      barangays: () => body.querySelector('header.top select'),
      bar: () => body.querySelector('.viewing'),
      settle: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
    };
  }

  it('B20: a folded group stays folded after a reload, and is never folded over the page that opens', async () => {
    const first = await open('/dashboard/overview');
    expect(first.isOpen('Administration')).toBe(true);
    first.fold('Administration');
    expect(first.isOpen('Administration')).toBe(false);
    expect(first.body.querySelector('nav.side')!.textContent).not.toContain('Access control');
    TestBed.resetTestingModule();

    const t = await open('/dashboard/overview');
    expect(t.isOpen('Administration')).toBe(false);
    // A page of that group, opened from the search or a notice.
    await t.go('/access/roles');
    await t.settle(() => t.isOpen('Administration'));
    expect(t.marks()).toEqual(['Access control: true', 'Roles: page']);
    // Folded on purpose, it stays so on this page; the next page shows its mark again.
    t.fold('Administration');
    expect(t.isOpen('Administration')).toBe(false);
    await t.go('/access/audit-log');
    await t.settle(() => t.isOpen('Administration'));
    expect(t.marks()).toEqual(['Access control: true', 'Audit log: page']);
  });

  it('B22: one page is the current page, also on the pages under it', async () => {
    const t = await open('/access/roles/new');
    expect(t.marks()).toEqual(['Access control: true', 'Roles: page']);
    await t.go('/access/permissions?person=mswdo2');
    expect(t.marks()).toEqual(['Access control: true', 'Admin users: page']);
    await t.go('/settings/barangays');
    expect(t.marks()).toEqual(['System settings: true', 'Barangays: page']);
    // No section: nothing is marked.
    await t.go('/search?q=clinic');
    expect(t.marks()).toEqual([]);
  });

  it('B21: the barangay box stands where a page can be narrowed by it, and nowhere else', async () => {
    const t = await open('/dokyu/request-queue');
    expect(t.barangays()).not.toBeNull();
    await t.go('/chats');
    expect(t.barangays()).not.toBeNull();
    for (const url of ['/account/password', '/search?q=clinic', '/no-access', '/not-found']) {
      await t.go(url);
      expect(t.barangays(), url).toBeNull();
      expect(text(t.body.querySelector('header.top')), url).not.toContain('Whole LGU');
    }
    await t.go('/access/roles');
    expect(t.barangays()).toBeNull();
    expect(text(t.body.querySelector('header.top'))).toContain('Whole LGU');
  });

  it('B9: viewing as someone, the bar says that saving is real and under whose name; back leads to where one started', async () => {
    const t = await open('/access/admin-users');
    expect(t.bar()).toBeNull();
    t.access.rememberViewAsReturn('/access/admin-users?person=editor1');
    await t.access.viewAs('editor1');
    await t.go('/');
    expect(text(t.bar())).toBe(
      'You are viewing the portal as Content Editor 1. What you save here is real and is logged under your own name. Back to my own view',
    );
    t.bar()!.querySelector('button')!.click();
    await t.settle(() => t.router.url === '/access/admin-users?person=editor1');
    expect(t.bar()).toBeNull();
    expect(t.access.viewingAs()).toBe(false);
  });

  it('B3: a view that ended by itself says why, until OK', async () => {
    const t = await open('/access/admin-users');
    await t.access.viewAs('editor1');
    api.on((c) => (c.headers['x-view-as'] ? envelope(404, 'NOT_FOUND') : undefined));
    await t.access.refresh();
    await t.settle(() => text(t.bar()).startsWith('You are back in your own view.'));
    expect(text(t.bar())).toContain('Content Editor 1');
    t.bar()!.querySelector('button')!.click();
    await t.settle(() => !t.bar());
  });

  it('L12: a hidden tab asks for no unread chats, and coming back asks at once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: Date.now() });
    const asked = () => api.calls.filter((c) => c.path === '/staff/request-chats').length;
    const t = await open('/dashboard/overview');
    await t.settle(() => asked() === 1);
    vi.advanceTimersByTime(60_000);
    await t.settle(() => asked() === 2);
    const tab = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(10 * 60_000);
    tab.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await t.settle(() => asked() > 2);
    expect(asked()).toBe(3);
    // It asks for the number alone, which the server doesn't log.
    const questions = api.calls.filter((c) => c.path === '/staff/request-chats').map((c) => new URLSearchParams(c.search));
    expect(questions.every((q) => q.get('filter') === 'unread' && q.get('count_only') === '1')).toBe(true);
  });
});
