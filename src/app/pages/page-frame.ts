import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../core/access';
import { Tab } from '../core/nav';
import { Icon } from '../core/ui';

/** The top of every sub function page: banner, sub function pills, four figures. */
@Component({
  selector: 'app-page-frame',
  imports: [RouterLink, Icon],
  template: `
    <section class="banner rise">
      <svg class="rings" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle class="halo" cx="560" cy="10" r="190" />
        <circle class="halo" cx="560" cy="10" r="120" />
        <path class="wave" d="M0 214 C 120 176, 230 240, 350 204 S 520 192, 600 218 L 600 240 L 0 240 Z" />
      </svg>
      <span class="chip"><app-icon [name]="tab().icon" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 320px; gap: var(--s-1)">
        <h1>{{ title() }}</h1>
        <p>{{ desc() }}</p>
      </div>
      <div class="wrap" style="gap: var(--s-2); align-items: center">
        <span class="pill plain on-brand">{{ live() ? 'Live data' : 'Sample data' }}</span>
        @if (action()) {
          <button type="button" class="btn gold" (click)="act.emit()">{{ action() }}</button>
        }
      </div>
    </section>

    <nav class="subtabs" [attr.aria-label]="tab().label + ' sub functions'">
      @for (s of subs(); track s.slug) {
        <a [routerLink]="['/', tab().key, s.slug]" [class.active]="s.slug === active()" [attr.aria-current]="s.slug === active() ? 'page' : null">{{ s.label }}</a>
      }
    </nav>

    @if (tab().key === 'sakuna' && active() === 'hotlines') {
      <nav class="wrap" aria-label="Coordination review"><a class="btn" routerLink="/sakuna/hotlines/coordination">Coordination directory review screens</a></nav>
    }
    @if (tab().key === 'access' && ['roles', 'permissions', 'audit-log'].includes(active())) {
      <nav class="wrap" aria-label="Operational access review"><a class="btn" [routerLink]="active() === 'roles' ? '/access/roles/disaster' : active() === 'permissions' ? '/access/permissions/operational' : '/access/audit-log/operational'">Operational scope review screens</a></nav>
    }
    @if (stats().length) {
      <section class="stats" aria-label="Key figures">
        @for (k of stats(); track k[0]) {
          <div class="stat rise lift d1">
            <span class="chip" [class]="'chip tone-' + k[3]"><app-icon [name]="k[2]" [size]="20" /></span>
            <div><b>{{ k[1] }}</b><span class="muted">{{ k[0] }}</span></div>
          </div>
        }
      </section>
    }
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }`,
})
export class PageFrame {
  private readonly access = inject(AccessService);
  readonly tab = input.required<Tab>();
  readonly active = input.required<string>();
  readonly title = input.required<string>();
  readonly desc = input.required<string>();
  readonly stats = input<string[][]>([]);
  readonly action = input('');
  /** True on pages that show the server's records (API mode) rather than sample data. */
  readonly live = input(false);
  readonly act = output<void>();
  /** Only the sub functions this person was given. */
  protected readonly subs = computed(() => this.tab().subs.filter((s) => canOpenSub(this.access.current(), this.tab().key, s.slug)));
}
