import { Location } from '@angular/common';
import { inject } from '@angular/core';
import { NavigationError, Router } from '@angular/router';

/**
 * After a deploy, a tab opened on the previous build still asks for that build's page files, which no longer exist.
 * The browser then cannot load the page and the sidebar seems to do nothing. These helpers spot that failure so the
 * portal can load the new build once, at the address the person asked for.
 */

/** True when a navigation failed because a page's code file could not be loaded (Chrome, Firefox, Safari wording). */
export function isStaleBuildError(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null | undefined;
  const text = `${e?.name ?? ''} ${e?.message ?? String(error ?? '')}`;
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk [\w-]+ failed/i.test(
    text,
  );
}

const KEY = 'milagros.stale-build-reload';
/** A reload for the same address within this time is not tried again, so a real outage cannot loop. */
const WINDOW_MS = 60_000;

/** Loads the requested address afresh, at most once a minute for the same address. Returns whether it reloaded. */
export function reloadForNewBuild(
  url: string,
  deps: { storage?: Pick<Storage, 'getItem' | 'setItem'> | null; now?: () => number; assign?: (url: string) => void } = {},
): boolean {
  const storage = deps.storage === undefined ? safeSession() : deps.storage;
  const now = (deps.now ?? Date.now)();
  try {
    const last = JSON.parse(storage?.getItem(KEY) ?? 'null') as { url: string; at: number } | null;
    if (last && last.url === url && now - last.at < WINDOW_MS) return false;
    storage?.setItem(KEY, JSON.stringify({ url, at: now }));
  } catch {
    // Storage blocked: still reload once; the browser cache is the thing being fixed.
  }
  (deps.assign ?? ((u: string) => location.assign(u)))(url);
  return true;
}

/**
 * The browser's Back or Forward to such a page: the browser already shows its address, and right after this the router goes
 * back to the page that stays open (app.config.ts, "computed"), which would stop the load. For that moment the address
 * carries no page number, so the router moves nothing; then the number is back and the page loads where it is, and Back and
 * Forward still count right.
 */
function loadInPlace(at: Location, load: () => void) {
  const url = at.path(true),
    place = at.getState() as Record<string, unknown> | null;
  at.replaceState(url, '', { ...place, ɵrouterPageId: undefined });
  queueMicrotask(() => {
    at.replaceState(url, '', place);
    load();
  });
}

/** The router's error handler: a stale page file loads the address asked for afresh; anything else is left to the router. */
export function handleStaleBuild(e: NavigationError, deps: Parameters<typeof reloadForNewBuild>[1] & { reload?: () => void } = {}): void {
  if (!isStaleBuildError(e.error)) return;
  const at = inject(Location),
    { reload = () => location.reload(), ...rest } = deps;
  const byBrowser = inject(Router).currentNavigation()?.trigger === 'popstate';
  reloadForNewBuild(e.url, byBrowser ? { ...rest, assign: () => loadInPlace(at, reload) } : rest);
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
