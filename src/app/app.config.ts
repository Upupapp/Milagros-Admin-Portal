import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withNavigationErrorHandler } from '@angular/router';

import { routes } from './app.routes';
import { NavHistory } from './core/nav-history';
import { handleStaleBuild } from './core/stale-build';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // A tab still on a previous deploy cannot load the new page files: load the address afresh once.
    provideRouter(routes, withNavigationErrorHandler(handleStaleBuild)),
    // Back links return to the page the person came from: the trail starts with the first page.
    provideAppInitializer(() => void inject(NavHistory)),
  ],
};
