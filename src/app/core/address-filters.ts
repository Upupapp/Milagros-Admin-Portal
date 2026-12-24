import { effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';

const path = (url: string) => url.split(/[?#]/)[0];

/**
 * Edge matrix O1, O2, O7 to O10 and O12 (25 Dec 2026): a list's filters, search and page live in its address, so Back
 * from a record, a reload and a copied link open the same list. Staff working down a list started again after every
 * record. Call it in a page's constructor, after the page has read its address.
 *
 * `want` gives the parameters for what is chosen now; null (a default) leaves one out, so a plain list keeps a plain
 * address. The entry is replaced, not added: Back still leaves the list. `read` is called when a link changes the
 * address of the page already on screen (the side menu's own link clears the filters).
 */
export function keepInAddress(want: () => Record<string, string | null>, read?: (q: ParamMap) => void): void {
  const route = inject(ActivatedRoute),
    router = inject(Router);
  /** What this page is writing now, so its own change is neither read back nor compared with the old address. */
  let sent: Record<string, string | null> | null = null;
  effect(() => {
    const now = want();
    untracked(() => {
      const q = route.snapshot?.queryParamMap;
      if (!q || Object.entries(now).every(([k, v]) => (sent && k in sent ? sent[k] : q.get(k)) === v)) return;
      // The person has already opened something else: its page is on the way and must not be stopped.
      const next = router.getCurrentNavigation?.();
      if (next && path(router.serializeUrl(next.extractedUrl)) !== path(router.url)) return;
      const mine = (sent = now);
      const done = () => {
        if (sent === mine) sent = null;
      };
      void Promise.resolve(
        router.navigate([], { relativeTo: route, queryParams: now, queryParamsHandling: 'merge', replaceUrl: true }),
      ).then(done, done);
    });
  });
  let opened = false;
  route.queryParamMap?.pipe(takeUntilDestroyed()).subscribe((q) => {
    if (opened && !sent) read?.(q);
    opened = true;
  });
}

const PAGES_KEY = 'milagros-admin.list-pages.v1';
/** The lists whose pages are remembered: the last ones opened. */
const LISTS = 20;

/**
 * What a list is stored under. Its filters can hold a name searched for, so only a short sum of them is kept in the browser,
 * never the words.
 */
function keyOf(list: string): string {
  let sum = 5381;
  for (let i = 0; i < list.length; i++) sum = ((sum * 33) ^ list.charCodeAt(i)) >>> 0;
  return list.length + '-' + sum.toString(36);
}
function remembered(): [string, (string | null)[]][] {
  try {
    const all: unknown = JSON.parse(sessionStorage.getItem(PAGES_KEY) ?? '[]');
    return Array.isArray(all) ? all.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1])) : [];
  } catch {
    return [];
  }
}
/**
 * A server list is read page after page by cursor, so `?page=3` alone can't open page 3. The cursors of the pages opened
 * (the first is null) are kept for this tab under the list's own key: its name, filters and barangay, as a sum.
 */
export function rememberPages(list: string, cursors: (string | null)[]): void {
  const key = keyOf(list);
  try {
    sessionStorage.setItem(PAGES_KEY, JSON.stringify([...remembered().filter((x) => x[0] !== key), [key, cursors]].slice(-LISTS)));
  } catch {
    // Without storage the list opens on its first page.
  }
}
/** The cursors up to `page` (1 is the first page), or null when this tab never opened it. */
export function recallPages(list: string, page: number): (string | null)[] | null {
  const key = keyOf(list);
  const cursors = remembered().find((x) => x[0] === key)?.[1];
  return cursors && Number.isInteger(page) && page > 1 && cursors.length >= page ? cursors.slice(0, page) : null;
}
