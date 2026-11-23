import { NavigationError } from '@angular/router';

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

/** The router's error handler: a stale page file reloads the target address; anything else is left to the router. */
export function handleStaleBuild(e: NavigationError): void {
  if (isStaleBuildError(e.error)) reloadForNewBuild(e.url);
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
