import { Routes } from '@angular/router';
import { anySubGuard, apiMode } from '../../core/guards';
import { OVERVIEW_TABS, OVERVIEW_TITLE, OverviewSection, overviewSubs } from '../../core/overview';

const PAGES: Record<OverviewSection, Routes[number]['loadComponent']> = {
  sakuna: () => import('./pending-overview').then((m) => m.PendingOverview),
  tulong: () => import('./pending-overview').then((m) => m.PendingOverview),
  dokyu: () => import('./pending-overview').then((m) => m.PendingOverview),
  residents: () => import('./pending-overview').then((m) => m.PendingOverview),
  payments: () => import('./pending-overview').then((m) => m.PendingOverview),
};

/**
 * Dashboard redesign DB-03 (Q-01, Q-55): `/{tab}/overview` for the five sections, placed before `:tab/:sub` (where
 * `subGuard` would send it to No access, since `overview` is not one of their subs). It opens for anyone who can open
 * any sub of the tab (`anySubGuard`); no new grant, and `core/nav.ts` is unchanged. API builds only: every figure is
 * the server's. Every older route and deep link is untouched.
 */
export const OVERVIEW_ROUTES: Routes = OVERVIEW_TABS.map((tab) => ({
  path: tab + '/overview',
  pathMatch: 'full',
  canMatch: [apiMode],
  canActivate: [anySubGuard],
  data: { tab, sub: 'overview', subs: overviewSubs(tab), section: tab },
  title: OVERVIEW_TITLE[tab] + ' · Milagros Admin',
  loadComponent: PAGES[tab],
}));
