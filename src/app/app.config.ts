import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withNavigationErrorHandler } from '@angular/router';

import { routes } from './app.routes';
import { handleStaleBuild } from './core/stale-build';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // A tab still on a previous deploy cannot load the new page files: load the address afresh once.
    provideRouter(routes, withNavigationErrorHandler(handleStaleBuild)),
  ],
};
