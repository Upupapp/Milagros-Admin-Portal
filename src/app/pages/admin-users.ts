import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AccessService, can, canOpenSub } from '../core/access';
import { TABS, tabByKey } from '../core/nav';
import { Icon, initials } from '../core/ui';
import { PageFrame } from './page-frame';

/** The people who can sign in, read from the live access state. */
@Component({
  selector: 'app-admin-users',
  imports: [PageFrame, Icon],
  template: `
    <app-page-frame [tab]="tab" active="admin-users" title="Admin users" [stats]="stats()" [action]="canInvite() ? 'Invite an admin' : ''" (act)="invite()"
      desc="Everyone who can sign in to this portal. Open a person to choose their tabs, sub functions, items, and whether they see the whole LGU or only some barangays." />
    <section class="card stack rise d2" style="gap: var(--s-2)" aria-labelledby="u-h">
      <h2 id="u-h" class="sr-only">Admin users</h2>
      <div class="scroll-x">
        <table style="min-width: 720px"><caption class="sr-only">Admin users</caption>
          <thead><tr><th>Person</th><th>Role</th><th>Scope</th><th>Tabs</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr>
                <td><span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="avatar" [class]="'avatar tone-' + (r.superAdmin ? 'brand' : 'brand-soft')">{{ r.initials }}</span><span style="font-weight: 500">{{ r.name }}</span></span></td>
                <td style="color: var(--slate)">{{ r.role }}</td>
                <td><span class="pill plain" [class]="'pill plain tone-' + (r.lgu ? 'gold' : 'blue')"><app-icon name="pin" [size]="12" />{{ r.scope }}</span></td>
                <td><span class="wrap" style="align-items: center; gap: var(--s-2); flex-wrap: nowrap"><span class="track" style="width: 56px"><span class="grow" [style.width.%]="r.pct"></span></span><span style="color: var(--slate)">{{ r.tabs }} of 14</span></span></td>
                <td style="text-align: right">
                  @if (r.superAdmin) { <span class="muted">Always full access</span> } @else if (r.me) { <span class="muted">You</span> } @else if (canOpen()) { <button type="button" class="btn small" (click)="edit(r.id)">{{ canInvite() ? 'Edit access' : 'View access' }}</button> }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="muted">Access is given tab by tab. Use "View the portal as" in the top bar to see exactly what a person sees.</p>
    </section>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }`,
})
export class AdminUsers {
  private readonly access = inject(AccessService);
  private readonly router = inject(Router);
  protected readonly tab = tabByKey('access')!;

  protected readonly rows = computed(() =>
    this.access.all().map((p) => {
      const tabs = p.superAdmin ? TABS.length : Object.keys(p.tabs).length;
      return {
        id: p.id,
        name: p.name,
        role: p.role,
        superAdmin: p.superAdmin,
        me: p.id === this.access.current().id,
        initials: initials(p.name),
        lgu: p.scope === 'lgu',
        scope: p.scope === 'lgu' ? 'Whole LGU' : p.scope.join(', '),
        tabs,
        pct: Math.round((tabs / TABS.length) * 100),
      };
    }),
  );
  protected readonly stats = computed(() => {
    const all = this.access.all();
    const lgu = all.filter((p) => p.scope === 'lgu').length;
    return [
      ['Admin users', String(all.length), 'users', 'blue'],
      ['Whole-LGU access', String(lgu), 'building', 'gold'],
      ['Barangay-scoped', String(all.length - lgu), 'pin', 'green'],
      ['Roles in use', String(new Set(all.map((p) => p.role)).size), 'shield', 'slate'],
    ];
  });

  /** Inviting creates an account, so it needs Grant, and Permissions to finish the job. */
  protected readonly canOpen = computed(() => canOpenSub(this.access.current(), 'access', 'permissions'));
  protected readonly canInvite = computed(() => this.canOpen() && can(this.access.current(), 'access', 'Permissions', 'Grant'));

  protected invite() {
    if (!this.canInvite()) return;
    this.edit(this.access.invite());
  }

  protected edit(id: string) {
    void this.router.navigate(['/', 'access', 'permissions'], { queryParams: { person: id } });
  }
}
