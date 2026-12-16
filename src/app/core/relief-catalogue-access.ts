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
