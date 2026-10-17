import { startConnectedPortal, showPortalConfigurationError, showPortalConfigurationLoading } from './app/core/portal-config';

showPortalConfigurationLoading(document);
void startConnectedPortal({
  baseURI: document.baseURI,
  portalOrigin: location.origin,
  fetchFn: window.fetch.bind(window),
  showError: () => showPortalConfigurationError(document),
  bootstrap: async (config, identity) => {
    const [{ bootstrapApplication }, { App }, { appConfig }, { API_CONFIG }, { configureConnectedSessionScope }, { REFRESH_SYNC, RefreshSync }] = await Promise.all([
      import('@angular/platform-browser'), import('./app/app'), import('./app/app.config'),
      import('./app/core/api-config'), import('./app/core/session'), import('./app/core/refresh-sync'),
    ]);
    configureConnectedSessionScope(identity);
    return bootstrapApplication(App, { providers: [
      ...appConfig.providers,
      { provide: API_CONFIG, useValue: { mode: 'api', baseUrl: config.apiBaseUrl } },
      { provide: REFRESH_SYNC, useFactory: () => new RefreshSync({ namespace: identity }) },
    ] });
  },
});
