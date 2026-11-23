import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app/app.routes';
import { AccessService, PEOPLE, canOpenSub } from '../app/core/access';
import { TABS } from '../app/core/nav';

/**
 * Walks the portal as each sample person: opens every page they are given, switches every tab on it,
 * and follows every link it shows. A link shown to someone must never lead them to a dead end.
 */
export const DEAD = /is not here|^No access|not found|Page not found/i;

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

  // The sidebar's own pages are queued already: a link to one of them is not opened a second time.
  const seen = new Set<string>(starts);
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
    if (/^\/(no-access|not-found)/.test(router.url) || DEAD.test(h1)) {
      dead.push(url + ' -> "' + (h1 || router.url) + '" (shown on ' + from + ')');
      continue;
    }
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

/**
 * The two people who can open the most pages are walked in files of their own (`walk-super-admin.spec.ts`,
 * `walk-auditor.spec.ts`), so the three walks run side by side; `walk.spec.ts` walks everyone else.
 */
export const WALKED_ALONE = ['sa', 'viewer'];

/** Registers the walk for these people. */
export function describeWalk(people = PEOPLE) {
  describe('walking the portal as each sample person', () => {
    for (const p of people) {
      it(
        p.name + ': every link shown leads somewhere they can open',
        async () => {
          const r = await walk(p.id);
          expect(r.errors, 'errors').toEqual([]);
          expect(r.dead, 'dead ends').toEqual([]);
          expect(r.visited).toBeGreaterThanOrEqual(r.starts);
        },
        // About 30 s on a quiet machine, but the three walks run side by side, so a busy one (another gate, another
        // build) can take several times that. The walk is bounded (700 pages at most): this limit only stops a hang.
        600_000,
      );
    }
  });
}
