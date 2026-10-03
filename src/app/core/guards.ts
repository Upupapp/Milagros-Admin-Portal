import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AccessService, canOpenSub } from './access';
import { TABS, tabByKey } from './nav';

/** The portal needs a signed-in person. */
export const authGuard: CanActivateFn = () => (inject(AccessService).signedIn() ? true : inject(Router).createUrlTree(['/sign-in']));

/** Someone already signed in skips the sign-in screen. */
export const guestGuard: CanActivateFn = () => (inject(AccessService).signedIn() ? inject(Router).createUrlTree(['/']) : true);

/** Sends a person to the first sub function they were given. */
export const homeRedirect: CanActivateFn = () => {
  const access = inject(AccessService);
  const router = inject(Router);
  const me = access.current();
  for (const tab of TABS) {
    const sub = tab.subs.find((s) => canOpenSub(me, tab.key, s.slug));
    if (sub) return router.createUrlTree(['/', tab.key, sub.slug]);
  }
  return router.createUrlTree(['/no-access']);
};

/** Blocks a tab or sub function the person was not given, even by typed address. */
export const subGuard: CanActivateFn = (route) => {
  const access = inject(AccessService);
  const router = inject(Router);
  const tab = route.paramMap.get('tab') ?? (route.data['tab'] as string);
  const sub = route.paramMap.get('sub') ?? (route.data['sub'] as string);
  const known = tabByKey(tab)?.subs.some((s) => s.slug === sub);
  if (!known) return router.createUrlTree(['/not-found']);
  if (canOpenSub(access.current(), tab, sub)) return true;
  return router.createUrlTree(['/no-access']);
};
