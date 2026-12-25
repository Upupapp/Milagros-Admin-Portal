import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { until } from '../../testing/until';
import { routes } from '../app.routes';
import { AccessService } from '../core/access';

async function start(as: string | null, url = '/') {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  if (as) access.signIn(as);
  else access.signOut();
  await harness.navigateByUrl(url);
  harness.detectChanges();
  const body = harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const q = <T extends Element>(sel: string) => Array.from(body.querySelectorAll<T>(sel));
  const click = (el: Element) => {
    (el as HTMLElement).click();
    harness.detectChanges();
  };
  // Waits for a navigation to finish rather than a fixed time: lazy pages load at their own pace.
  const settle = async () => {
    const nav = TestBed.inject(Router);
    await new Promise((r) => setTimeout(r, 60));
    for (let i = 0; i < 800 && nav.currentNavigation(); i++) await new Promise((r) => setTimeout(r, 25));
    harness.detectChanges();
  };
  return {
    harness,
    body,
    q,
    click,
    settle,
    access,
    router: TestBed.inject(Router),
    go: async (u: string) => {
      await harness.navigateByUrl(u);
      harness.detectChanges();
    },
  };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('signing in', () => {
  it('sends anyone not signed in to the sign-in screen, whatever address they type', async () => {
    const { router, go } = await start(null, '/dokyu/request-queue');
    expect(router.url).toBe('/sign-in');
    await go('/access/permissions');
    expect(router.url).toBe('/sign-in');
  });

  it('lists the sample accounts and enters as the chosen one', async () => {
    const { q, click, settle, router, access } = await start(null);
    const accounts = q('.acct').map(text);
    expect(accounts).toHaveLength(8);
    expect(accounts[1]).toContain('MSWDO Staff 2');
    expect(accounts[2]).toContain('MSWDO Head');
    // FE-22: the two MDRRMO sample people with the MDRRMO role (approved by the owner, 19 Nov 2026).
    expect(accounts[6]).toContain('MDRRMO Head');
    expect(accounts[7]).toContain('MDRRMO Staff 1');
    expect(accounts[1]).toContain('3 of 14 tabs');
    click(q('.acct')[1]);
    await settle();
    expect(access.signedIn()!.id).toBe('mswdo2');
    expect(router.url).toBe('/dashboard/my-work-queue');
  });

  it('N31 (25 Dec 2026): opens the page they asked for before signing in, and their first page when they can’t open it', async () => {
    const sa = await start(null, '/dokyu/request-queue');
    expect(sa.router.url).toBe('/sign-in');
    sa.click(sa.q('.acct')[0]);
    await until(() => sa.router.url === '/dokyu/request-queue');
    TestBed.resetTestingModule();
    const staff = await start(null, '/access/permissions');
    staff.click(staff.q('.acct')[1]);
    await until(() => staff.router.url === '/dashboard/my-work-queue');
    expect(staff.access.signedIn()!.id).toBe('mswdo2');
  });

  it('signs out back to the sign-in screen', async () => {
    const { q, click, settle, router, access } = await start('sa');
    click(q('header.top .btn').find((b) => text(b) === 'Sign out')!);
    await settle();
    expect(access.signedIn()).toBeNull();
    expect(router.url).toBe('/sign-in');
  });

  it('lets only the Super Admin view the portal as someone else, with no dropdown for it on the bar (owner, 17 Dec 2026)', async () => {
    const staff = await start('mswdo2');
    expect(staff.q('.viewas select')).toHaveLength(0);
    staff.access.viewAs('sa');
    expect(staff.access.current().id).toBe('mswdo2');
    TestBed.resetTestingModule();
    const sa = await start('sa');
    expect(sa.q('.viewas select')).toHaveLength(0);
    sa.access.viewAs('viewer');
    sa.harness.detectChanges();
    expect(text(sa.q('.viewing')[0])).toContain('viewing the portal as Auditor');
  });
});

describe('global search', () => {
  it('finds pages and records, and links a queue record straight to it', async () => {
    const { q, go } = await start('sa');
    await go('/search?q=DOK-2026-1188');
    const hits = q('main .hit');
    expect(hits.some((h) => text(h).includes('Death Certificate copy') && text(h).includes('Dokyu › Request queue'))).toBe(true);
    expect(hits.find((h) => text(h).includes('Request queue'))!.getAttribute('href')).toBe('/dokyu/request-queue?open=DOK-2026-1188');
    await go('/search?q=fees');
    expect(q('main .hit').some((h) => h.getAttribute('href') === '/dokyu/fees')).toBe(false); // Services shows the fees (Kim, 25 Dec 2026)
    expect(q('main .hit').some((h) => h.getAttribute('href') === '/dokyu/services-catalogue')).toBe(true);
  });

  it('never shows what the person cannot open', async () => {
    const { q, go } = await start('mswdo2');
    await go('/search?q=Sample%20Resident%2019');
    const hits = q('main .hit').map(text);
    // Sample Resident 19 is in Matanglad; MSWDO Staff 2 sees only Tawad and Bacolod.
    expect(hits).toEqual([]);
    await go('/search?q=Tawad');
    expect(q('main .hit').length).toBeGreaterThan(0);
    expect(q('main .hit').every((h) => /Residents|Dokyu|Tulong|Barangay Tawad/.test(text(h)))).toBe(true);
    // A barangay outside their scope is not offered, nor a tab they lack.
    await go('/search?q=Bangad');
    expect(q('main .hit')).toHaveLength(0);
    await go('/search?q=permissions');
    expect(q('main .hit')).toHaveLength(0);
    await go('/search?q=banner');
    expect(q('main .hit')).toHaveLength(0);
  });
});

describe('reading a record', () => {
  it('opens any row in a side panel, for a view-only person too', async () => {
    const { q, click, go } = await start('viewer');
    await go('/tulong/programs');
    click(q('main tbody .link')[0]);
    const panel = q('main [aria-labelledby="v-h"]')[0];
    expect(text(panel)).toContain('Medical AICS');
    expect(text(panel)).toContain('Hospital bill, medicine or lab costs');
    expect(panel.querySelector('.btn.primary')).toBeNull(); // no edit for view-only
  });
});

describe('alerts and uploads', () => {
  it('shows how many records are new, and opens a panel that links to the work queue', async () => {
    const { q, click } = await start('sa');
    const bell = q('header.top .bell')[0];
    expect(Number(text(bell))).toBeGreaterThan(0);
    click(bell);
    const panel = q('header.top #bell-panel')[0];
    expect(panel.querySelectorAll('li').length).toBeGreaterThan(0);
    expect(text(panel)).toContain('Open my work queue');
  });

  it('takes an uploaded photo for a Home banner', async () => {
    const { q, click, go, harness } = await start('sa');
    await go('/app-content/home-banners');
    click(q('main .tile')[0].querySelector('.btn')!);
    const input = q<HTMLInputElement>('main .editor input[type=file]')[0];
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'new.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    // The photo is read asynchronously: wait for it to be in the form, however long that takes.
    await until(
      () => q<HTMLSelectElement>('main .editor select').some((sel) => sel.value.startsWith('data:image/png')),
      () => harness.detectChanges(),
    );
    click(q('main .editor .btn.primary')[0]);
    expect(q<HTMLImageElement>('main .tile img')[0].getAttribute('src')).toMatch(/^data:image\/png/);
  });
});

describe('search, in depth', () => {
  it('forgives spelling and understands Filipino or English words', async () => {
    const { q, go } = await start('sa');
    await go('/search?q=clearnace');
    expect(q('main .hit').some((h) => text(h).includes('Barangay Clearance'))).toBe(true);
    await go('/search?q=ayuda');
    expect(q('main .hit').some((h) => text(h).includes('Tulong'))).toBe(true);
    await go('/search?q=funeral');
    expect(q('main .hit').some((h) => text(h).includes('Burial AICS'))).toBe(true);
  });

  it('finds people, services, barangays and things to do, grouped by kind', async () => {
    const { q, go } = await start('sa');
    await go('/search?q=mswdo');
    expect(q('main .hit').some((h) => h.getAttribute('href') === '/access/permissions?person=mswdo2')).toBe(true);
    await go('/search?q=cedula');
    expect(q('main h2').map(text)).toContain('Services and programs');
    await go('/search?q=invite');
    expect(q('main h2').map(text)).toContain('Things to do');
    expect(q('main .hit').some((h) => text(h).includes('Invite an admin'))).toBe(true);
    await go('/search?q=pending review tawad');
    expect(q('main .hit').length).toBeGreaterThan(0);
    expect(q('main .hit').every((h) => /Tawad/.test(text(h)))).toBe(true);
  });

  it('filters results by kind and highlights the match', async () => {
    const { q, click, go } = await start('sa');
    await go('/search?q=tawad');
    const all = q('main .hit').length;
    click(q('main .chipb').find((b) => text(b).startsWith('Barangays'))!);
    expect(q('main .hit')).toHaveLength(1);
    expect(all).toBeGreaterThan(1);
    expect(q('main .hit .m').map(text)).toContain('Tawad');
  });

  it('filters the whole portal when a barangay result is chosen', async () => {
    const { q, click, settle, go, access, router } = await start('sa');
    await go('/search?q=moises');
    click(q('main button.hit')[0]);
    await settle();
    expect(access.scopeFilter()).toBe('Moises R. Espinosa');
    expect(router.url).toBe('/dashboard/overview');
  });

  it('offers a correction when nothing matches', async () => {
    const { q, go } = await start('sa');
    await go('/search?q=cedola%20zzz');
    expect(q('main .hit')).toHaveLength(0);
    expect(text(q('main')[0])).toContain('Nothing matches');
    await go('/search?q=indegancy');
    expect(q('main .hit').length + q('main a[href*="q=indigency"]').length).toBeGreaterThan(0);
  });

  it('suggests as you type in the top bar, and remembers recent searches', async () => {
    const { q, harness, settle, router } = await start('sa');
    const box = q<HTMLInputElement>('#gsearch')[0];
    box.value = 'dok-1188';
    box.dispatchEvent(new Event('input'));
    harness.detectChanges();
    const options = q('#gsuggest li');
    expect(text(options[0])).toContain('Death Certificate copy');
    expect(text(options.at(-1)!)).toContain('See all results');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(router.url).toBe('/dokyu/request-queue?open=DOK-2026-1188');
    box.dispatchEvent(new Event('focus'));
    harness.detectChanges();
    expect(text(q('#gsuggest li')[0])).toContain('dok-1188');
  });
});
