import { Injector, inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, CanMatchFn, RedirectCommand, Router, RouterStateSnapshot } from '@angular/router';
import { API_SAKUNA_SUBS, AccessService, apiHidden, apiHiddenPage, can, canManageChats, canOpenChats, canOpenSub } from './access';
import { tabByKey } from './nav';
import { canOpenOverview, isOverviewTab } from './overview';
import { Refusal, refusalState } from './refusal';
import { SAKUNA_GROUPS, canOpenSakunaFaq, landingTabs } from './sakuna-groups';
import { TypedKeep } from './typed-work';

/**
 * N31 (25 Dec 2026): the page asked for before signing in, opened after it. Only an address inside this portal: never
 * another site, nor sign-in or a refusal page. It travels with the navigation, never in the link itself. '' for none.
 */
export function pageAsked(url: unknown): string {
  if (typeof url !== 'string' || !/^\/[^/\\]/.test(url) || url.includes('\\')) return '';
  return /^\/(sign-in|no-access|not-found)(?![\w-])/.test(url) ? '' : url;
}

/** The portal needs a signed-in person. In API mode a saved session is checked with the server first. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const access = inject(AccessService);
  const router = inject(Router);
  await access.ready();
  if (access.signedIn()) return true;
  const next = pageAsked(state.url);
  return new RedirectCommand(router.createUrlTree(['/sign-in']), next ? { state: { next } } : undefined);
};

/** Someone already signed in skips the sign-in screen. */
export const guestGuard: CanActivateFn = async () => {
  const access = inject(AccessService);
  const router = inject(Router);
  const typed = inject(TypedKeep);
  // Sign out (shell.ts) comes here still signed in, so a page with typed work has asked first and the person may stay.
  const leaving = (router.currentNavigation()?.extras.info as { signOut?: boolean } | undefined)?.signOut;
  // Signing out also ends a first check that still waits for the server's answer.
  if (leaving) {
    access.signOut();
    typed.drop();
  }
  await access.ready();
  return access.signedIn() ? router.createUrlTree(['/']) : true;
};

/** Matches only with a backend configured: the live (server) pages take these addresses, local mode keeps the sample pages. */
export const apiMode: CanMatchFn = () => inject(AccessService).mode === 'api';
/** Historical exercise screens are available only through an explicit local-mode build. */
export const localMode: CanMatchFn = () => inject(AccessService).mode === 'local';
/**
 * A page that only has a sample version (owner, 23 Nov 2026: an API build never passes sample data off as live). In an
 * API build its address goes to Not found, as a sub function in API_HIDDEN_SUBS does; the sample-data build opens it.
 * Links to it are not shown in API builds (`sample-notice.spec.ts` lists these pages).
 */
export const sampleOnly: CanActivateFn = () => (inject(AccessService).mode === 'api' ? inject(Router).createUrlTree(['/not-found']) : true);

/** DOKYU-TWO-SERVICES (Kim, answer 4): only the Super Admin may add a Dokyu service, even by typed address. */
export const dokyuAdminGuard: CanActivateFn = () => {
  const access = inject(AccessService);
  return access.current().superAdmin ? true : inject(Router).createUrlTree(['/no-access']);
};

/**
 * To No access, which names the page that was refused and opens it once it is given (B14, 26 Dec 2026). 'reload': a second
 * closed page, opened from there (a notice, say), is told too, though the address stays the same.
 */
function refuse(router: Router, state: RouterStateSnapshot, refused: Omit<Refusal, 'url'>): RedirectCommand {
  return new RedirectCommand(router.createUrlTree(['/no-access']), {
    state: refusalState({ ...refused, url: state.url ?? '' }),
    onSameUrlNavigation: 'reload',
  });
}
/** A page's own name, from its title: "New advisory · Milagros Admin". */
const titleOf = (route: ActivatedRouteSnapshot) => {
  const title = route.routeConfig?.title;
  return typeof title === 'string' ? title.split(' · ')[0] : undefined;
};

/** Sends a person to the first sub function they were given. */
export const homeRedirect: CanActivateFn = () => {
  const access = inject(AccessService);
  const router = inject(Router);
  const me = access.current();
  for (const tab of access.tabs()) {
    const sub = tab.subs.find((s) => canOpenSub(me, tab.key, s.slug));
    if (sub) return router.createUrlTree(['/', tab.key, sub.slug]);
  }
  return router.createUrlTree(['/no-access']);
};

/**
 * QA (10 Dec 2026): a section's own address (`/residents`) opens its first page the person may see, instead of Not
 * found while the sidebar marks the section. A section that exists but isn't theirs is no mistyped address: No access says
 * which one it is (B15, 26 Dec 2026).
 */
export const tabLanding: CanActivateFn = (route, state) => {
  const access = inject(AccessService);
  const router = inject(Router);
  const key = route.paramMap.get('tab') ?? '';
  const tab = access.tabs().find((t) => t.key === key);
  if (tab && isOverviewTab(tab.key) && canOpenOverview(access.current(), tab.key)) return router.createUrlTree(['/', tab.key, 'overview']);
  const sub = tab?.subs.find((s) => canOpenSub(access.current(), tab.key, s.slug));
  if (tab && sub) return router.createUrlTree(['/', tab.key, sub.slug]);
  const exists = tabByKey(key)?.subs.some((s) => access.mode !== 'api' || !apiHidden(key, s.slug));
  return exists ? refuse(router, state, { tab: key }) : router.createUrlTree(['/not-found']);
};

/** Hides a tab or sub function the person was not given, even by typed address. The server refuses its calls too. */
export const subGuard: CanActivateFn = (route, state) => {
  const access = inject(AccessService);
  const router = inject(Router);
  const tab = route.paramMap.get('tab') ?? (route.data['tab'] as string);
  const sub = route.paramMap.get('sub') ?? (route.data['sub'] as string);
  const known =
    tabByKey(tab)?.subs.some((s) => s.slug === sub) || (access.mode === 'api' && tab === 'sakuna' && API_SAKUNA_SUBS.includes(sub));
  // A sub function an API build does not show (API_HIDDEN_SUBS) is not there at all, for everyone; nor is the sub
  // function's own page when only that page is hidden (API_HIDDEN_PAGES: the route is `:tab/:sub`).
  const ownPage = route.paramMap.has('sub') && !route.paramMap.has('id');
  if (!known || (access.mode === 'api' && (apiHidden(tab, sub) || (ownPage && apiHiddenPage(tab, sub)))))
    return router.createUrlTree(['/not-found']);
  // Kim, 25 Dec 2026: Services shows each fee, so an old Fees link opens it there (with the service it names).
  if (feesInServices(access.current(), tab, sub))
    return router.createUrlTree(['/dokyu/services-catalogue'], { queryParams: route.queryParams });
  if (!canOpenSub(access.current(), tab, sub)) return refuse(router, state, { tab, sub });
  // QA-04 L7: a page that only does one action (data.action on data.item, API builds) needs it, even by typed address.
  const action = route.data['action'] as string | undefined,
    item = route.data['item'] as string | undefined;
  if (action && item && access.mode === 'api' && !can(access.current(), tab, item, action))
    return refuse(router, state, { tab, sub, name: titleOf(route), action });
  return true;
};

/**
 * Sakuna v2: a page that merges several sub functions opens for anyone who holds at least one of them
 * (`data.subs`; `data.sub` stays the page's own, for the crumb). The server still filters each source by its own
 * permission, so nobody sees more than before.
 */
export const anySubGuard: CanActivateFn = (route, state) => {
  const access = inject(AccessService);
  const router = inject(Router);
  const tab = route.data['tab'] as string;
  const subs = (route.data['subs'] as string[] | undefined) ?? [route.data['sub'] as string];
  return subs.some((s) => canOpenSub(access.current(), tab, s))
    ? true
    : refuse(router, state, { tab, sub: route.data['sub'] as string, name: titleOf(route) });
};

/**
 * Sakuna › Evacuation centres in API builds is the managed centre directory (Centre profiles). Someone who holds
 * Evacuation centres but not Centre profiles gets a page that says so, instead of a "no access" dead end (Sakuna v2 D1).
 */
export const centresEntryGuard: CanActivateFn = () => {
  const access = inject(AccessService);
  const router = inject(Router);
  const me = access.current();
  if (canOpenSub(me, 'sakuna', 'centre-profiles')) return true;
  if (canOpenSub(me, 'sakuna', 'evacuation-centres')) return router.createUrlTree(['/sakuna/evacuation-centres/not-available']);
  // E2E1-12: someone with another tab of the group (the MSWDO Officer: Evacuees) lands on their first one, as the sidebar does.
  const group = SAKUNA_GROUPS.find((g) => g.key === 'evacuation-centres');
  const first = group ? landingTabs(group, me, access.mode === 'local' ? 'local' : 'api')[0] : undefined;
  if (first && first.path !== '/sakuna/evacuation-centres') return router.parseUrl(first.path);
  return router.createUrlTree(['/no-access']);
};

/** FE-17: the staff Sakuna FAQ opens for anyone who can open any Sakuna page (the sidebar lists it for the same people). */
export const sakunaFaqGuard: CanActivateFn = () => {
  const access = inject(AccessService);
  const subs = access.tabs().find((t) => t.key === 'sakuna')?.subs ?? [];
  return canOpenSakunaFaq(access.current(), access.mode === 'local' ? 'local' : 'api', subs)
    ? true
    : inject(Router).createUrlTree(['/no-access']);
};

/**
 * Request chats (FE-12): the inbox opens for anyone who can open the Dokyu request queue or the Tulong applications, and
 * in API builds for anyone who reads Command & response (incident report chats, 23 Nov 2026).
 */
export const chatsGuard: CanActivateFn = () => {
  const access = inject(AccessService);
  return canOpenChats(access.current(), access.mode === 'api') ? true : inject(Router).createUrlTree(['/no-access']);
};

/**
 * Chat settings: for people who work at least one Dokyu or Tulong item, or (API builds) hold Respond on Command & response
 * for the MDRRMO's tools. The sample build checks the office rule itself.
 */
export const chatSettingsGuard: CanActivateFn = async () => {
  const access = inject(AccessService);
  const injector = inject(Injector);
  const router = inject(Router);
  const me = access.current();
  // The sample store comes with the chat code, so it is not part of the first download.
  const ok =
    access.mode === 'api' ? canManageChats(me, true) : injector.get((await import('./chat-sample')).ChatSample).offices(me).length > 0;
  return ok ? true : router.createUrlTree(['/no-access']);
};

/**
 * One person page (owner, 18 Dec 2026). A person's extra access, office assignments and contacts area are changed from
 * that person in Admin users, never by choosing them again on another page. In an API build these pages open for one
 * person (`?person=`); without one, anyone who can open Admin users goes there to choose the person first. Someone who
 * has Permissions but not Admin users keeps the old pages, with their own staff list.
 */
export const personPageGuard: CanActivateFn = (route) => {
  const access = inject(AccessService);
  if (access.mode !== 'api' || route.queryParamMap.get('person')) return true;
  return canOpenSub(access.current(), 'access', 'admin-users') ? inject(Router).createUrlTree(['/access/admin-users']) : true;
};

/** Whether a person page opens from Admin users for this person (so it shows no staff list of its own). */
export function opensFromPerson(access: AccessService, person: string | null | undefined): boolean {
  return access.mode === 'api' && !!person && canOpenSub(access.current(), 'access', 'admin-users');
}

/**
 * Dokyu › Fees is gone for anyone who can open Services, which shows every fee (Kim, 25 Dec 2026): no menu item, no search
 * entry, and its address opens Services. The `fees` sub function stays in the access model, shared with the server. Someone
 * given Fees without Services (the Municipal Treasurer's role) keeps the page: it is the only fee list they can open.
 */
export function feesInServices(me: Parameters<typeof canOpenSub>[0], tab: string, slug: string): boolean {
  return tab === 'dokyu' && slug === 'fees' && canOpenSub(me, 'dokyu', 'services-catalogue');
}

/**
 * One person page (owner, 18 Dec 2026): Access control › Permissions is not a place of its own for anyone who can open
 * Admin users (its pages open from each person there), so the sidebar and the search leave it out for them.
 */
export function hiddenInNav(me: Parameters<typeof canOpenSub>[0], tab: string, slug: string): boolean {
  return tab === 'access' && slug === 'permissions' && canOpenSub(me, 'access', 'admin-users');
}
