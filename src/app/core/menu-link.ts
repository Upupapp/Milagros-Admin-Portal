import { EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { CanDeactivateFn, ChildrenOutletContexts, Router, RouterOutlet } from '@angular/router';

/**
 * What the side menu's links and a group's tabs tell the router (`[info]="menuLink"`), 25 Dec 2026. Pressing the link of
 * the page already open did nothing: the address is the same, so a search or a filter that isn't in it stayed on. The
 * shell then opens the page afresh, as it does from anywhere else.
 */
export const MENU_LINK = { menu: true } as const;

/** The router is following a menu link now. */
export const fromMenu = (router: Router): boolean => router.currentNavigation()?.extras.info === MENU_LINK;

/**
 * Opens the page in `outlet` afresh without leaving it: a new page, with nothing chosen, searched or typed. It asks what
 * leaving asks (the route's `canDeactivate`), so typed work is never lost by it. False when the person stays.
 */
export async function openAfresh(outlet: RouterOutlet, contexts: ChildrenOutletContexts, router: Router): Promise<boolean> {
  const env: EnvironmentInjector | undefined = contexts.getContext(outlet.name)?.injector;
  if (!outlet.isActivated || !env) return false;
  const page: unknown = outlet.component,
    route = outlet.activatedRoute,
    here = router.routerState.snapshot;
  for (const leave of (route.snapshot.routeConfig?.canDeactivate ?? []) as CanDeactivateFn<unknown>[])
    if ((await runInInjectionContext(env, () => leave(page, route.snapshot, here, here))) !== true) return false;
  // The question took a while and the person has gone on to another page.
  if (!outlet.isActivated || outlet.component !== page) return false;
  outlet.deactivate();
  outlet.activateWith(route, env);
  return true;
}
