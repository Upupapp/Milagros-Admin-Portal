import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withNavigationErrorHandler, withRouterConfig } from '@angular/router';

import { routes } from './app.routes';
import { NavHistory } from './core/nav-history';
import { handleStaleBuild } from './core/stale-build';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // A tab still on a previous deploy cannot load the new page files: load the address afresh once.
    // Live run L3.4 (25 Dec 2026): when the person stays on a page that asked before losing typed work, the browser's Back
    // had already moved one page, and the router only wrote this page's address over that one. Each "stay" used up a page,
    // so leaving later landed one page too far. "computed" goes forward again instead, for every page that asks.
    provideRouter(routes, withNavigationErrorHandler(handleStaleBuild), withRouterConfig({ canceledNavigationResolution: 'computed' })),
    // Back links return to the page the person came from: the trail starts with the first page.
    provideAppInitializer(() => void inject(NavHistory)),
  ],
};
