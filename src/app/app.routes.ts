import { Routes } from '@angular/router';
import { homeRedirect, subGuard } from './core/guards';
import { Shell } from './layout/shell';
import { NoAccess } from './pages/no-access';

export const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirect], component: NoAccess },
      { path: 'no-access', component: NoAccess, title: 'No access · Milagros Admin' },
      { path: 'dashboard/overview', canActivate: [subGuard], data: { tab: 'dashboard', sub: 'overview' }, title: 'Dashboard · Milagros Admin', loadComponent: () => import('./pages/dashboard').then((m) => m.Dashboard) },
      { path: 'access/admin-users', canActivate: [subGuard], data: { tab: 'access', sub: 'admin-users' }, title: 'Admin users · Milagros Admin', loadComponent: () => import('./pages/admin-users').then((m) => m.AdminUsers) },
      { path: 'access/permissions', canActivate: [subGuard], data: { tab: 'access', sub: 'permissions' }, title: 'Permissions · Milagros Admin', loadComponent: () => import('./pages/access-editor').then((m) => m.AccessEditor) },
      { path: ':tab/:sub', canActivate: [subGuard], title: 'Milagros Admin', loadComponent: () => import('./pages/config-page').then((m) => m.ConfigPage) },
      { path: '**', component: NoAccess },
    ],
  },
];
