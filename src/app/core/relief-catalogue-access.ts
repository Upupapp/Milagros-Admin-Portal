import { AccessService, can } from './access';
import type { ApiConfig } from './api-config';
/**
 * Flow 3 walk (17 Dec 2026): the "Warehouses, items & cycles" card, and the More menu's link to it, show only to someone
 * who can add or edit those records: on the live system, on their own account, with the Manage relief catalogue action.
 * Everyone else saw a card that only said they could not use it.
 */
export function reliefCatalogueShown(access: AccessService, config: ApiConfig) {
  return (
    config.mode === 'api' &&
    !!config.baseUrl &&
    !!access.signedIn() &&
    access.signedIn()?.id === access.current().id &&
    !access.viewingAs() &&
    can(access.current(), 'sakuna', 'Relief & logistics', 'Manage relief catalogue')
  );
}

/**
 * D2 (25 Dec 2026): the server sends each person only what they were given: the operations of their own relief office,
 * the programs they are assigned to, and the stock and hand-outs of their own warehouses. The rest is left out of an
 * ordinary answer, so an empty list or a zero may only be theirs. Only the Super Admin is sent everything, so a page
 * tells only them that there is none; anyone else reads whose it is.
 */
export function seesAllRelief(access: Pick<AccessService, 'current'>): boolean {
  return access.current().superAdmin;
}
