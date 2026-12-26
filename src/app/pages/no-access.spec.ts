import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { envelope, fakeBackend } from '../../testing/fake-api';
import { STAFF_ME } from '../../testing/staff-me.fixtures';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService, StaffMe } from '../core/access';
import { API_CONFIG } from '../core/api-config';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** MSWDO Staff 2 as the server sends them after the Super Admin changed what they can do. */
function mswdo2(change: (me: StaffMe) => void): StaffMe {
  const me = structuredClone(STAFF_ME.mswdo2) as StaffMe;
  change(me);
  return me;
}
/** Only these sections are left. */
const only = (...keys: string[]) =>
  mswdo2((me) => {
    me.sidebar = me.sidebar.filter((t) => keys.includes(t.key));
    for (const key of Object.keys(me.person.tabs)) if (!keys.includes(key)) delete me.person.tabs[key];
  });
const withPrograms = () =>
  mswdo2((me) => {
    me.sidebar.find((t) => t.key === 'tulong')!.subs.push({ label: 'Programs', slug: 'programs' });
    me.person.tabs['tulong'].subs.push('programs');
    me.person.tabs['tulong'].items['Programs'] = ['View'];
  });
/** Reads advisories, writes none. */
const readsAdvisories = () =>
  mswdo2((me) => {
    me.sidebar.push({
      key: 'sakuna',
      label: 'Sakuna',
      cluster: 'Services',
      lgu_only: false,
      actions: ['View'],
      subs: [{ label: 'Advisories & alerts', slug: 'advisories-and-alerts' }],
      visible_barangays: ['Tawad', 'Bacolod'],
    });
    me.person.tabs['sakuna'] = { subs: ['advisories-and-alerts'], items: { 'Advisories & alerts': ['View'] } };
  });

/**
 * B4, B14 and B15 (26 Dec 2026). The page that stops someone said "You don't have access to this page" and offered "Go to my
 * first page"; it named nothing, and for a new colleague without a role that button led back to the same page.
 */
describe('the pages that stop someone', () => {
  let api: ReturnType<typeof fakeBackend>;
  /** What the server answers for one's own access; null for the usual answer. */
  let served: StaffMe | null;
  let down: boolean;

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    served = null;
    down = false;
    api = fakeBackend();
    api.on((c) => {
      if (c.path !== '/staff/me' || c.headers['x-view-as']) return undefined;
      return down ? envelope(503, 'UNAVAILABLE') : served ? { status: 200, body: served } : undefined;
    });
  });
  afterEach(() => {
    TestBed.inject(AccessService).signOut();
    api.restore();
    vi.useRealTimers();
    sessionStorage.clear();
    localStorage.clear();
  });

  async function open(url: string, as = 'mswdo2') {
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
    const main = () => harness.routeNativeElement!.ownerDocument.body.querySelector('main')!;
    return {
      access,
      router,
      go,
      main,
      title: () => text(main().querySelector('h1')),
      button: (label: string) => [...main().querySelectorAll('button')].find((b) => text(b) === label),
      /** The person's own sections, as the page offers them and as the menu has them. */
      offered: () => [...main().querySelectorAll('app-open-pages a')].map((a) => a.getAttribute('href')),
      menu: () => [...main().ownerDocument.querySelectorAll('nav.side a.tab')].map((a) => a.getAttribute('href')),
      settle: (ready: () => boolean) => until(ready, () => harness.detectChanges()),
    };
  }

  it('names the closed page, says whom to ask, and offers the pages one has, as the menu lists them', async () => {
    const t = await open('/tulong/programs');
    expect(t.router.url).toBe('/no-access');
    expect(t.title()).toBe("You can't open Tulong › Programs");
    expect(text(t.main())).toContain('Ask the Super Admin to add it to what you can do.');
    expect(t.offered()).toHaveLength(4);
    expect(t.offered()).toEqual(t.menu());
    expect(text(t.main().querySelector('app-open-pages'))).toContain('Resident registry');
  });

  it('Check again: still closed it says so with the time, and once it is given it opens the page', async () => {
    const t = await open('/tulong/programs');
    t.button('Check again')!.click();
    await t.settle(() => /Still closed to you\. Checked at \d/.test(text(t.main())));
    expect(t.title()).toBe("You can't open Tulong › Programs");
    served = withPrograms();
    t.button('Check again')!.click();
    await t.settle(() => t.router.url === '/tulong/programs');
  });

  it('Check again without an answer says so, and never "still closed"', async () => {
    const t = await open('/tulong/programs');
    down = true;
    t.button('Check again')!.click();
    await t.settle(() => text(t.main()).includes("The server didn't answer. Check your connection and try again."));
    expect(text(t.main())).not.toContain('Still closed');
  });

  it('a page closed a moment ago says that it was changed, and opens again with one press once it is given back', async () => {
    const t = await open('/tulong/applications');
    served = only('dashboard', 'residents');
    await t.access.refresh();
    await t.settle(() => t.title() === 'Tulong › Applications is no longer open to you');
    expect(text(t.main())).toContain('Your access was just changed.');
    served = null;
    await t.access.refresh();
    await t.settle(() => t.title() === 'Tulong › Applications is open to you now');
    t.button('Open it')!.click();
    await t.settle(() => t.router.url === '/tulong/applications');
  });

  it('a second closed page, opened from this one, is told by its own name', async () => {
    const t = await open('/tulong/programs');
    t.button('Check again')!.click();
    await t.settle(() => text(t.main()).includes('Still closed to you.'));
    await t.go('/digital-id/resident-ids');
    await t.settle(() => /^You can't open Resident ID › /.test(t.title()));
    expect(text(t.main())).not.toContain('Still closed to you.');
    await t.go('/access/roles');
    await t.settle(() => t.title() === "You can't open Access control › Roles");
  });

  it('a page that needs one action more names the page and the action', async () => {
    served = readsAdvisories();
    const t = await open('/sakuna/advisories-and-alerts/compose');
    expect(t.router.url).toBe('/no-access');
    expect(t.title()).toBe("You can't open New advisory");
    expect(text(t.main())).toContain('It needs “Edit advisory” on Sakuna › Advisories & alerts.');
  });

  it("a section's own address opens its first page, says when the section is closed, and is not found when there is none", async () => {
    const t = await open('/access');
    expect(t.router.url).toBe('/no-access');
    expect(t.title()).toBe("You can't open Access control");
    await t.go('/settings');
    await t.settle(() => t.title() === "You can't open System settings");
    await t.go('/dokyu');
    expect(t.router.url).toMatch(/^\/dokyu\/./);
    await t.go('/nowhere');
    expect(t.router.url).toBe('/not-found');
  });

  it('the Super Admin gets the first page of the section for /access and /settings', async () => {
    const t = await open('/access', 'sa');
    expect(t.router.url).toBe('/access/admin-users');
    await t.go('/settings');
    expect(t.router.url).toBe('/settings/barangays');
  });

  it('someone without any page reads what is missing and who gives it, with no button that leads back here', async () => {
    served = only();
    const t = await open('/');
    expect(t.router.url).toBe('/no-access');
    expect(t.title()).toBe("Your account doesn't open any page yet");
    expect(text(t.main())).toContain('As MSWDO Staff 2.');
    expect(text(t.main())).not.toContain('Go to my first page');
    t.button('Check again')!.click();
    await t.settle(() => /No page yet\. Checked at \d/.test(text(t.main())));
    // The role arrives: the first page opens by itself.
    served = null;
    await t.access.refresh();
    await t.settle(() => t.router.url === '/dashboard/my-work-queue');
  });

  it('someone without any page is looked up again every half minute, and not while the tab is hidden', async () => {
    served = only();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const t = await open('/');
    const asked = () => api.calls.filter((c) => c.path === '/staff/me').length;
    const before = asked();
    vi.advanceTimersByTime(30_000);
    expect(asked()).toBe(before + 1);
    await t.access.refresh();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.advanceTimersByTime(90_000);
    expect(asked()).toBe(before + 1);
    hidden.mockRestore();
    await t.go('/not-found');
    const left = asked();
    vi.advanceTimersByTime(60_000);
    expect(asked()).toBe(left);
  });

  it('while viewing the portal as someone, the page speaks about them', async () => {
    const t = await open('/access/admin-users', 'sa');
    await t.access.viewAs('editor1');
    await t.go('/tulong/programs');
    expect(t.title()).toBe("Content Editor 1 can't open Tulong › Programs");
    expect(text(t.main())).toContain('You are viewing the portal as them, so you see what they see.');
  });

  it('a mistyped address: what may be wrong, and the pages one has', async () => {
    const t = await open('/dokyu/no-such-page');
    expect(t.router.url).toBe('/not-found');
    expect(t.title()).toBe("That page doesn't exist");
    expect(t.offered()).toEqual(t.menu());
  });
});
