import { Component, computed, inject, input } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { hiddenInNav } from '../core/guards';

/**
 * The one tab row of an Access control section (owner, 17 Dec 2026: "tidy up this ui"). Staff permissions, Office
 * assignments and the emergency contacts' directory access sat as stacked pills above a note; Roles and the Audit log
 * had a lone "Emergency contacts: …" pill. Every one is now a tab in the shared segmented bar, the open page marked.
 */
const SECTIONS: Record<string, { label: string; link: string; sub?: string }[]> = {
  // Roles describes roles: the list, and what each role can do with emergency contacts side by side (read only).
  roles: [
    { label: 'Roles', link: '/access/roles' },
    { label: 'Emergency contacts', link: '/access/roles/disaster' },
  ],
  // One person page (owner, 18 Dec 2026): someone who can open Admin users changes a person's access from that
  // person's page, so for them these pages open from a person (a back link, no tabs) and Admin users carries the one
  // page that is about everyone at once: who holds which offices (below). Anyone else keeps the three tabs.
  permissions: [
    { label: 'Staff permissions', link: '/access/permissions' },
    { label: 'Office assignments', link: '/access/permissions/office-access' },
    { label: 'Emergency contacts', link: '/access/permissions/operational' },
  ],
  'admin-users': [
    { label: 'Admin users', link: '/access/admin-users' },
    { label: 'Office assignments', link: '/access/permissions/office-access', sub: 'permissions' },
  ],
  'audit-log': [
    { label: 'Audit log', link: '/access/audit-log' },
    { label: 'Emergency contacts', link: '/access/audit-log/operational' },
  ],
};

@Component({
  selector: 'app-access-tabs',
  imports: [RouterLink],
  template: `
    @if (tabs().length > 1) {
      <nav class="segbar" [attr.aria-label]="label()">
        @for (t of tabs(); track t.link) {
          <a [routerLink]="t.link" [class.on]="t.link === here()" [attr.aria-current]="t.link === here() ? 'page' : null">{{ t.label }}</a>
        }
      </nav>
    }
  `,
  styles: `:host { display: block; min-width: 0; }`,
})
export class AccessTabs {
  /** The Access control section: roles, admin-users, permissions or audit-log. */
  readonly section = input.required<string>();
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  /** The open page's path, without its query or fragment. */
  protected readonly here = computed(() => this.url().split(/[?#]/)[0]);
  private readonly access = inject(AccessService);
  protected readonly tabs = computed(() => {
    const me = this.access.current();
    const api = this.access.mode === 'api';
    // Permissions is not a menu item for whoever can open Admin users: its overview page shows Admin users' tabs.
    const section = api && this.section() === 'permissions' && hiddenInNav(me, 'access', 'permissions') ? 'admin-users' : this.section();
    // A tab shows only if the person can open where it leads.
    return (SECTIONS[section] ?? []).filter((t) => !t.sub || canOpenSub(me, 'access', t.sub));
  });
  protected readonly label = computed(() => (this.tabs()[0]?.label ?? 'Access') + ' pages');
}

export const ACCESS_SECTIONS = SECTIONS;
