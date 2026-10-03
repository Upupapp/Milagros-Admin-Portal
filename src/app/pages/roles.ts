import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService } from '../core/access';
import { tabByKey } from '../core/nav';
import { ROLES, ROLE_GROUPS, RoleGroup } from '../core/roles';
import { Icon } from '../core/ui';
import { PageFrame } from './page-frame';

/** Roles by office and position, as a Philippine municipality is organised. Each opens on its own page. */
@Component({
  selector: 'app-roles',
  imports: [PageFrame, RouterLink, Icon],
  template: `
    <app-page-frame [tab]="tab" active="roles" title="Roles" [stats]="stats()"
      desc="Ready-made access for each office and position of the municipality and its barangays. Give a person a role as a starting point, then adjust their tabs, sub functions and items one by one." />

    <div class="wrap rise" style="gap: var(--s-2); align-items: center">
      <label class="search">
        <span class="sr-only">Search roles</span>
        <app-icon name="search" [size]="16" />
        <input type="search" [value]="query()" (input)="query.set($any($event.target).value); page.set(0)" placeholder="Search a position or an office" />
      </label>
      <div class="wrap" style="gap: var(--s-1)" role="group" aria-label="Kind of office">
        @for (g of groups; track g) { <button type="button" class="filter" [class.on]="group() === g" [attr.aria-pressed]="group() === g" (click)="group.set(g); page.set(0)">{{ g }}</button> }
      </div>
    </div>

    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="r-h">
      <div class="wrap" style="justify-content: space-between; align-items: baseline; gap: var(--s-2)"><h2 id="r-h">{{ query().trim() ? 'Matching roles' : group() }}</h2><span class="muted">{{ rows().length }} roles</span></div>
      <div class="scroll-x">
        <table style="min-width: 760px">
          <thead><tr><th>Position</th><th>Where it comes from</th><th>Level of access</th><th>People</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
            @for (r of shown(); track r.key) {
              <tr>
                <td><a class="name" [routerLink]="['/access/roles', r.key]">{{ r.title }}</a><br /><span class="muted">{{ r.where }}</span></td>
                <td style="color: var(--slate)">{{ r.basis }}</td>
                <td><span class="pill plain" [class]="'pill plain tone-' + (r.scope === 'lgu' ? 'gold' : 'blue')"><app-icon name="pin" [size]="12" />{{ r.scope === 'lgu' ? 'Whole LGU' : 'Own barangay' }}</span></td>
                <td style="color: var(--slate)">{{ r.people }}</td>
                <td style="text-align: right"><a class="btn small" [routerLink]="['/access/roles', r.key]">Open</a></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (pages() > 1) {
        <nav class="wrap" style="align-items: center; justify-content: flex-end; gap: var(--s-2)" aria-label="Pages of roles">
          <button type="button" class="btn small" [disabled]="page() === 0" (click)="page.set(page() - 1)">Previous</button>
          <span class="muted">Page {{ page() + 1 }} of {{ pages() }}</span>
          <button type="button" class="btn small" [disabled]="page() >= pages() - 1" (click)="page.set(page() + 1)">Next</button>
        </nav>
      }
      @if (!rows().length) { <p class="muted">No role matches that. Clear the search.</p> }
      <p class="muted" style="line-height: 1.5">Positions follow the Local Government Code (RA 7160, Sec. 443 for the municipality and Sec. 387 for the barangay), the special laws that created later offices, and the offices the Municipality of Milagros lists on its website. Which tabs each position opens here is a starting point for the LGU to confirm.</p>
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--s-3); }
    .search { position: relative; flex: 1 1 240px; max-width: 320px; display: flex; align-items: center; } .search app-icon { position: absolute; left: var(--s-2); color: var(--muted); }
    .search input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-6); border-radius: var(--r-md); border: 1px solid #e2e8f0; background: var(--white); font-size: var(--fs-sm); color: var(--ink); }
    .filter { min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: 999px; border: 1px solid #e2e8f0; background: var(--white); color: var(--slate); font-size: var(--fs-sm); cursor: pointer; } .filter.on { border-color: var(--blue); background: var(--blue-50); color: var(--blue-800); font-weight: 500; }
    .name { font-weight: 500; color: var(--ink); text-decoration: none; } .name:hover { text-decoration: underline; }
  `,
})
export class Roles {
  private readonly access = inject(AccessService);
  protected readonly tab = tabByKey('access')!;
  protected readonly groups = ROLE_GROUPS;
  protected readonly group = signal<RoleGroup>('Frontline offices');
  protected readonly query = signal('');
  protected readonly page = signal(0);

  /** A search looks across every group; otherwise one group at a time, so the page stays one scroll. */
  protected readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const people = this.access.all();
    return ROLES.filter((r) => (q ? (r.title + ' ' + r.office + ' ' + r.basis).toLowerCase().includes(q) : r.group === this.group()))
      .map((r) => ({ ...r, where: r.office + (r.listed ? '' : " · not on the LGU's list of offices"), people: people.filter((p) => p.roleKey === r.key).length }));
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / 8)));
  protected readonly shown = computed(() => this.rows().slice(Math.min(this.page(), this.pages() - 1) * 8, Math.min(this.page(), this.pages() - 1) * 8 + 8));
  protected readonly stats = computed(() => {
    const people = this.access.all().filter((p) => !p.superAdmin);
    return [
      ['Roles', String(ROLES.length), 'shield', 'blue'], ['Offices', String(new Set(ROLES.map((r) => r.office)).size), 'building', 'gold'],
      ['People with a role', String(people.filter((p) => p.roleKey).length), 'users', 'green'], ['Custom access', String(people.filter((p) => !p.roleKey).length), 'gear', 'slate'],
    ];
  });
}
