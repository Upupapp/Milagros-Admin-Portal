import { Routes } from '@angular/router';
import { apiMode, authGuard, guestGuard, homeRedirect, subGuard } from './core/guards';
import { Shell } from './layout/shell';
import { NoAccess } from './pages/no-access';
import { NotFound } from './pages/not-found';

export const routes: Routes = [
  { path: 'sign-in', canActivate: [guestGuard], title: 'Sign in · Milagros Admin', loadComponent: () => import('./pages/sign-in').then((m) => m.SignIn) },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirect], component: NoAccess },
      { path: 'search', title: 'Search · Milagros Admin', loadComponent: () => import('./pages/search').then((m) => m.Search) },
      { path: 'not-found', component: NotFound, title: 'Not found · Milagros Admin' },
      { path: 'no-access', component: NoAccess, title: 'No access · Milagros Admin' },
      // Residents from the server (API mode, A2). In local mode these do not match and the sample pages below answer.
      { path: 'residents/resident-registry', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'resident-registry' }, title: 'Resident registry · Milagros Admin', loadComponent: () => import('./pages/live/resident-registry').then((m) => m.LiveResidentRegistry) },
      { path: 'residents/verification-queue', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'verification-queue' }, title: 'Verification queue · Milagros Admin', loadComponent: () => import('./pages/live/verification-queue').then((m) => m.LiveVerificationQueue) },
      { path: 'residents/households', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'households' }, title: 'Households · Milagros Admin', loadComponent: () => import('./pages/live/households').then((m) => m.LiveHouseholds) },
      { path: 'residents/duplicate-accounts', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'duplicate-accounts' }, title: 'Duplicate accounts · Milagros Admin', loadComponent: () => import('./pages/live/duplicates').then((m) => m.LiveDuplicates) },
      { path: 'residents/resident/:id', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'resident-registry' }, title: 'Resident · Milagros Admin', loadComponent: () => import('./pages/live/resident-page').then((m) => m.LiveResidentPage) },
      { path: 'residents/verification/:id', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'verification-queue' }, title: 'Verification review · Milagros Admin', loadComponent: () => import('./pages/live/verify-review').then((m) => m.LiveVerifyReview) },
      { path: 'residents/household/:id', canMatch: [apiMode], canActivate: [subGuard], data: { tab: 'residents', sub: 'households' }, title: 'Household · Milagros Admin', loadComponent: () => import('./pages/live/household-page').then((m) => m.LiveHouseholdPage) },
      { path: 'dashboard/overview', canActivate: [subGuard], data: { tab: 'dashboard', sub: 'overview' }, title: 'Dashboard · Milagros Admin', loadComponent: () => import('./pages/dashboard').then((m) => m.Dashboard) },
      { path: 'dashboard/my-work-queue', canActivate: [subGuard], data: { tab: 'dashboard', sub: 'my-work-queue' }, title: 'My work queue · Milagros Admin', loadComponent: () => import('./pages/work-queue').then((m) => m.WorkQueue) },
      { path: 'access/admin-users', canActivate: [subGuard], data: { tab: 'access', sub: 'admin-users' }, title: 'Admin users · Milagros Admin', loadComponent: () => import('./pages/admin-users').then((m) => m.AdminUsers) },
      { path: 'access/roles', canActivate: [subGuard], data: { tab: 'access', sub: 'roles' }, title: 'Roles · Milagros Admin', loadComponent: () => import('./pages/roles').then((m) => m.Roles) },
      { path: 'access/roles/:key', canActivate: [subGuard], data: { tab: 'access', sub: 'roles' }, title: 'Role · Milagros Admin', loadComponent: () => import('./pages/role-page').then((m) => m.RolePage) },
      { path: 'access/permissions', canActivate: [subGuard], data: { tab: 'access', sub: 'permissions' }, title: 'Permissions · Milagros Admin', loadComponent: () => import('./pages/access-editor').then((m) => m.AccessEditor) },
      { path: 'residents/duplicate-accounts', canActivate: [subGuard], data: { tab: 'residents', sub: 'duplicate-accounts' }, title: 'Duplicate accounts · Milagros Admin', loadComponent: () => import('./pages/duplicates').then((m) => m.Duplicates) },
      { path: 'digital-id/id-card-templates', canActivate: [subGuard], data: { tab: 'digital-id', sub: 'id-card-templates' }, title: 'ID card templates · Milagros Admin', loadComponent: () => import('./pages/id-template').then((m) => m.IdTemplate) },
      { path: 'notifications/broadcasts', canActivate: [subGuard], data: { tab: 'notifications', sub: 'broadcasts' }, title: 'Broadcasts · Milagros Admin', loadComponent: () => import('./pages/broadcasts').then((m) => m.Broadcasts) },
      { path: 'dokyu/add-service', canActivate: [subGuard], data: { tab: 'dokyu', sub: 'services-catalogue' }, title: 'Add a service · Milagros Admin', loadComponent: () => import('./pages/service-builder').then((m) => m.ServiceBuilder) },
      { path: 'tulong/add-program', canActivate: [subGuard], data: { tab: 'tulong', sub: 'programs' }, title: 'Add a program · Milagros Admin', loadComponent: () => import('./pages/service-builder').then((m) => m.ServiceBuilder) },
      { path: 'residents/resident/:id/review', title: 'Verification review · Milagros Admin', loadComponent: () => import('./pages/verify-review').then((m) => m.VerifyReview) },
      { path: 'residents/resident/:id', title: 'Resident · Milagros Admin', loadComponent: () => import('./pages/resident-page').then((m) => m.ResidentPage) },
      { path: 'residents/household/:id', title: 'Household · Milagros Admin', loadComponent: () => import('./pages/household-page').then((m) => m.HouseholdPage) },
      { path: 'digital-id/issue', canActivate: [subGuard], data: { tab: 'digital-id', sub: 'resident-ids' }, title: 'Issue a Resident ID · Milagros Admin', loadComponent: () => import('./pages/id-issue').then((m) => m.IdIssue) },
      { path: 'digital-id/card/:id', title: 'Resident ID · Milagros Admin', loadComponent: () => import('./pages/id-page').then((m) => m.IdPage) },
      { path: 'digital-id/wallet/:key', title: 'Government ID · Milagros Admin', loadComponent: () => import('./pages/wallet-type').then((m) => m.WalletType) },
      { path: 'digital-id/scan/:n', title: 'QR check · Milagros Admin', loadComponent: () => import('./pages/scan-page').then((m) => m.ScanPage) },
      { path: 'services/:key/new-request', title: 'New walk-in request · Milagros Admin', loadComponent: () => import('./pages/walk-in').then((m) => m.WalkIn) },
      { path: 'requests/:tab/:id', title: 'Request · Milagros Admin', loadComponent: () => import('./pages/request-page').then((m) => m.RequestPage) },
      { path: 'services/:key', title: 'Service · Milagros Admin', loadComponent: () => import('./pages/service-detail').then((m) => m.ServiceDetail) },
      { path: 'balita/:sub/:id', canActivate: [subGuard], data: { tab: 'balita' }, title: 'Preview · Milagros Admin', loadComponent: () => import('./pages/content-preview').then((m) => m.ContentPreview) },
      { path: ':tab/:sub/:id', canActivate: [subGuard], title: 'Record · Milagros Admin', loadComponent: () => import('./pages/record-page').then((m) => m.RecordPage) },
      { path: ':tab/:sub', canActivate: [subGuard], title: 'Milagros Admin', loadComponent: () => import('./pages/config-page').then((m) => m.ConfigPage) },
      { path: '**', component: NotFound, title: 'Not found · Milagros Admin' },
    ],
  },
];
