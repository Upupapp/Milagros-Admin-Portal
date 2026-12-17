import { Component, computed, inject, input } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';

/**
 * The one tab row of an Access control section (owner, 17 Dec 2026: "tidy up this ui"). Staff permissions, Office
 * assignments and the emergency contacts' directory access sat as stacked pills above a note; Roles and the Audit log
 * had a lone "Emergency contacts: …" pill. Every one is now a tab in the shared segmented bar, the open page marked.
 */
const SECTIONS: Record<string, { label: string; link: string }[]> = {
  // One person page (owner, 18 Dec 2026): Roles only defines roles, so it has no second tab; the Permissions pages
  // open for one person from Admin users (a back link, no tabs), and Roles › Emergency contacts went into each role.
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
  /** The Access control section: roles, permissions or audit-log. */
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
  protected readonly tabs = computed(() => SECTIONS[this.section()] ?? []);
  protected readonly label = computed(() => (this.tabs()[0]?.label ?? 'Access') + ' pages');
}

export const ACCESS_SECTIONS = SECTIONS;
