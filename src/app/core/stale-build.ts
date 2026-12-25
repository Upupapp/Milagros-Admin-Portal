import { Location } from '@angular/common';
import { InjectionToken, WritableSignal, inject, signal } from '@angular/core';
import { NavigationError, Router } from '@angular/router';
import { AccessService } from './access';
import { Toasts } from './toast';

/**
 * After a deploy, a tab opened on the previous build still asks for that build's page files, which no longer exist.
 * The browser then cannot load the page and the sidebar seems to do nothing. These helpers spot that failure so the
 * portal can load the new build once, at the address the person asked for.
 *
 * A dropped connection fails in the same way (25 Dec 2026). Loading the address then puts the browser's own error page over
 * the page the person was reading, so the portal is asked first whether it answers; until it does, the open page stays.
 */

/** What the person reads when a page, or the answer that opens the portal, doesn't come. */
export const PAGE_NOT_LOADED = "This page couldn't load. Check your connection.";

/**
 * Set when the portal's first page didn't open and nothing more is on its way: what Try again does. The root says it (app.ts), and
 * right after a sign-in its card (sign-in.ts).
 */
export const FIRST_PAGE_FAILED = new InjectionToken<WritableSignal<(() => void) | null>>('the first page did not open', {
  providedIn: 'root',
  factory: () => signal<(() => void) | null>(null),
});

/** A page didn't come and the portal is being asked whether it answers, for up to ten seconds: the shell still says "Opening…". */
export const ASKING_PORTAL = new InjectionToken<WritableSignal<boolean>>('the portal is being asked whether it answers', {
  providedIn: 'root',
  factory: () => signal(false),
});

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

/** How long the portal's own address may take to answer. */
const ANSWER_MS = 10_000;
/** Whether an address of the portal can be loaded now. */
async function portalAnswers(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    return (await fetch(document.baseURI, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(ANSWER_MS) })).ok;
  } catch {
    return false;
  }
}

/**
 * A page that fails while the browser already shows its address: its Back or Forward, or the portal's first page. Right after
 * this the router goes back to the page that stays open (app.config.ts, "computed"), which would stop the load; after a reload
 * it even counts from the wrong page and leaves the portal. For that moment the address carries no page number, so the router
 * moves nothing; then the number is back, the page can load where it is, and Back and Forward still count right.
 */
function keepPlace(at: Location): Promise<void> {
  const url = at.path(true),
    place = at.getState() as Record<string, unknown> | null;
  at.replaceState(url, '', { ...place, ɵrouterPageId: undefined });
  return Promise.resolve().then(() => at.replaceState(url, '', place));
}

type Deps = Parameters<typeof reloadForNewBuild>[1] & { reload?: () => void; answers?: () => Promise<boolean> };

/**
 * The router's error handler. A page file that doesn't load has the address asked for loaded afresh, once and only when the
 * portal answers. Otherwise the person reads why and can try again: over the page that stays open, or on the root's plain
 * screen when no page is open yet. Any other error over an open page is left to the router.
 */
export function handleStaleBuild(e: NavigationError, deps: Deps = {}): void {
  const { reload = () => location.reload(), assign = (url: string) => location.assign(url), answers = portalAnswers, ...rest } = deps;
  const router = inject(Router),
    at = inject(Location),
    toasts = inject(Toasts),
    failed = inject(FIRST_PAGE_FAILED),
    asking = inject(ASKING_PORTAL),
    signedIn = !!inject(AccessService).signedIn(),
    stale = isStaleBuildError(e.error);

  if (!router.lastSuccessfulNavigation()) {
    const tryAgain = async () => {
      failed.set(null);
      if (await answers()) reload();
      else failed.set(tryAgain);
    };
    void keepPlace(at).then(async () => {
      if (!(stale && (await answers()) && reloadForNewBuild(e.url, { ...rest, assign: reload }))) failed.set(tryAgain);
    });
    return;
  }
  if (!stale) return;
  // Signed out: nothing of that person may stay on the screen, so the sign-in page is loaded whatever the connection.
  if (!signedIn) return assign(e.url);

  const again = () => void load(true);
  // Toasts are drawn inside the portal only: over the sign-in card nobody saw why, nor Try again.
  const say = () =>
    pathOf(router.url) === '/sign-in' ? failed.set(again) : toasts.show('info', PAGE_NOT_LOADED, { label: 'Try again', run: again });
  /** Loads the address asked for, unless the person has gone on to another page while the portal was asked. */
  const load = async (pressed = false) => {
    const from = pathOf(router.url);
    asking.set(true);
    const ok = await answers().finally(() => asking.set(false));
    if (router.currentNavigation() || pathOf(router.url) !== from) return;
    if (ok && pressed) assign(e.url);
    else if (!ok || !reloadForNewBuild(e.url, { ...rest, assign })) say();
  };
  if (router.currentNavigation()?.trigger !== 'popstate') return void load();
  // The browser's Back and Forward can't wait for an answer: the router goes back to the open page right after this.
  if (!navigator.onLine || !reloadForNewBuild(e.url, { ...rest, assign: () => void keepPlace(at).then(reload) })) say();
}

const pathOf = (url: string) => url.split(/[?#]/)[0];

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
