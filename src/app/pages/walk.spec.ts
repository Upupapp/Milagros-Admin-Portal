import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { AccessService, PEOPLE, canOpenSub } from '../core/access';
import { TABS } from '../core/nav';

/**
 * Walks the portal as each sample person: opens every page they are given, switches every tab on it,
 * and follows every link it shows. A link shown to someone must never lead them to a dead end.
 */
const DEAD = /is not here|^No access|not found|Page not found/i;

async function walk(as: string) {
  localStorage.clear();
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  const access = TestBed.inject(AccessService);
  const router = TestBed.inject(Router);
  access.signIn(as);
  const body = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const me = access.current();
  const starts = TABS.flatMap((t) => t.subs.filter((s) => canOpenSub(me, t.key, s.slug)).map((s) => '/' + t.key + '/' + s.slug));

  const seen = new Set<string>();
  const queue: { url: string; from: string }[] = starts.map((url) => ({ url, from: 'sidebar' }));
  const dead: string[] = [];
  const errors: string[] = [];
  let visited = 0;

  const collect = (from: string) => {
    for (const a of Array.from(body().querySelectorAll<HTMLAnchorElement>('main a[href], nav a[href], header a[href]'))) {
      const href = a.getAttribute('href')!;
      if (!href.startsWith('/') || seen.has(href)) continue;
      seen.add(href);
      queue.push({ url: href, from });
    }
  };

  while (queue.length && visited < 700) {
    const { url, from } = queue.shift()!;
    visited++;
    try {
      await harness.navigateByUrl(url);
      harness.detectChanges();
    } catch (e) {
      errors.push(url + ' (from ' + from + '): ' + String(e).slice(0, 160));
      continue;
    }
    const h1 = body().querySelector('main h1')?.textContent?.trim() ?? '';
    if (/^\/(no-access|not-found)/.test(router.url) || DEAD.test(h1)) { dead.push(url + ' -> "' + (h1 || router.url) + '" (shown on ' + from + ')'); continue; }
    if (!h1) dead.push(url + ' -> no heading (shown on ' + from + ')');
    // Template code showing as text means a binding did not compile as intended.
    if ((body().querySelector('main')?.textContent ?? '').includes('{{')) errors.push(url + ': raw template text on the page');
    collect(url);
    // Each tab of a record page can show more links.
    const tabs = Array.from(body().querySelectorAll<HTMLButtonElement>('main [role=tab]'));
    for (let i = 0; i < tabs.length; i++) {
      try {
        Array.from(body().querySelectorAll<HTMLButtonElement>('main [role=tab]'))[i]?.click();
        harness.detectChanges();
        collect(url + ' › ' + (tabs[i].textContent ?? '').trim());
      } catch (e) {
        errors.push(url + ' tab ' + i + ': ' + String(e).slice(0, 160));
      }
    }
  }
  return { dead, errors, visited, starts: starts.length };
}

describe('walking the portal as each sample person', () => {
  for (const p of PEOPLE) {
    it(p.name + ': every link shown leads somewhere they can open', async () => {
      const r = await walk(p.id);
      expect(r.errors, 'errors').toEqual([]);
      expect(r.dead, 'dead ends').toEqual([]);
      expect(r.visited).toBeGreaterThanOrEqual(r.starts);
    }, 120000);
  }
});
