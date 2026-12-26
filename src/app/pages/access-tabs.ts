import { Component, computed, inject, input } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { hiddenInNav } from '../core/guards';
import { MENU_LINK } from '../core/menu-link';

/**
 * The one tab row of an Access control section (owner, 17 Dec 2026: "tidy up this ui"). What staff can do, their offices
 * and the emergency contacts' directory access sat as stacked pills above a note; Roles and the Audit log
 * had a lone "Emergency contacts: …" pill. Every one is now a tab in the shared segmented bar, the open page marked.
 */
const SECTIONS: Record<string, { label: string; link: string; sub?: string }[]> = {
  // One person page (owner, 18 Dec 2026): someone who can open Admin users changes a person's access from that
  // person's page, so for them these pages open from a person (a back link, no tabs). Anyone else keeps the three tabs,
  // under the names the same pages have there (B18, 26 Dec 2026).
  permissions: [
    { label: 'What they can do', link: '/access/permissions' },
    { label: 'Offices', link: '/access/permissions/office-access' },
    { label: 'Emergency contacts', link: '/access/permissions/operational' },
  ],
  // Owner, 19 Dec 2026 (option A): offices are on the role (Roles › Offices), and one person who differs is changed on
  // their page (Offices), so Admin users has no Offices tab.
  'admin-users': [{ label: 'Admin users', link: '/access/admin-users' }],
  // Owner, 18 Dec 2026: the Audit log is one page; its Record filter shows emergency contacts, and double-clicking a
  // row opens that record's history (the old Emergency contacts tab).
};

@Component({
  selector: 'app-access-tabs',
  imports: [RouterLink],
  template: `
    @if (tabs().length > 1) {
      <nav class="segbar" aria-label="What staff may do, see and reach">
        @for (t of tabs(); track t.link) {
          <a [routerLink]="t.link" [info]="menuLink" [class.on]="t.link === here()" [attr.aria-current]="t.link === here() ? 'page' : null">{{ t.label }}</a>
        }
      </nav>
    }
  `,
  // Without tabs it takes no room, so what stands beside it starts at the left edge.
  styles: `:host { display: block; min-width: 0; } :host(:empty) { display: none; }`,
})
export class AccessTabs {
  /** The Access control section: roles, admin-users, permissions or audit-log. */
  readonly section = input.required<string>();
  protected readonly menuLink = MENU_LINK;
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
}

export const ACCESS_SECTIONS = SECTIONS;
