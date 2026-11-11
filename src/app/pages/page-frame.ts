import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccessService, canOpenSub } from '../core/access';
import { Tab } from '../core/nav';
import { isOverviewTab } from '../core/overview';
import { Icon } from '../core/ui';

/** The top of every sub function page: banner, sub function pills, four figures. */
@Component({
  selector: 'app-page-frame',
  imports: [RouterLink, Icon],
  template: `
    @if (plain()) {
      <!-- UX-10: the Dashboard opens with its urgent task, so its head is a plain row, not a second green banner. -->
      <div class="plainhead"><h1>{{ title() }}</h1><span class="pill plain tone-brand-soft">{{ pill() || (live() ? 'Live data' : 'Sample data') }}</span>@if (desc()) { <p class="muted">{{ desc() }}</p> }</div>
    } @else {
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
        @if (chip()) { <span class="pill plain on-brand">{{ chip() }}</span> }
        <span class="pill plain on-brand">{{ pill() || (live() ? 'Live data' : 'Sample data') }}</span>
        <ng-content select="[inBanner]" />
        @if (action()) {
          <button type="button" class="btn gold" (click)="act.emit()" [attr.aria-expanded]="actionExpanded()" [attr.aria-controls]="actionControls() || null">{{ action() }}</button>
        }
      </div>
    </section>
    }

    <ng-content select="[afterBanner]" />
    <!-- Sakuna's sections are the shell's group tabs (Sakuna v2), so its pages do not repeat a row of sub-pills. -->
    @if (tab().key !== 'sakuna') {
    <nav class="subtabs" [attr.aria-label]="tab().label + ' sub functions'">
      <!-- Q-55: "Overview" first on the sections that have one (display only; core/nav.ts is unchanged). -->
      @if (overview()) {
        <a [routerLink]="['/', tab().key, 'overview']" [class.active]="active() === 'overview'" [attr.aria-current]="active() === 'overview' ? 'page' : null">Overview</a>
      }
      @for (s of subs(); track s.slug) {
        <a [routerLink]="['/', tab().key, s.slug]" [class.active]="s.slug === active()" [attr.aria-current]="s.slug === active() ? 'page' : null">{{ s.label }}</a>
      }
    </nav>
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
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }
    .plainhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); } .plainhead h1 { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; } .plainhead p { flex: 1 1 100%; font-size: var(--fs-sm); }
    /* Overviews on a phone: the main action is a full-width white pill under the text (OVERVIEW-SPEC §3). */
    @media (max-width: 480px) { :host(.ov) .banner > .wrap { flex: 1 1 100%; } :host(.ov) .banner .btn.gold { flex: 1 1 100%; justify-content: center; } }`,
  host: { '[class.ov]': 'actionExpanded() !== null' },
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
  /** Overrides the data pill ("Test data" when every reply on an overview is test data). */
  readonly pill = input('');
  /** A plain heading row instead of the green banner (the Dashboard, whose first banner is the urgent task). */
  readonly plain = input(false);
  /** An extra pill before the data pill, e.g. "Active event: …". */
  readonly chip = input('');
  /** When the action opens a panel (an overview's Export): whether it is open, and the panel's id. */
  readonly actionExpanded = input<boolean | null>(null);
  readonly actionControls = input('');
  /** API builds: the five sections with an Overview list it first among the sub-pills (Q-55). */
  protected readonly overview = computed(() => this.access.mode === 'api' && isOverviewTab(this.tab().key) && this.subs().length > 0);
  /** Only the sub functions this person was given. */
  protected readonly subs = computed(() => this.tab().subs.filter((s) => canOpenSub(this.access.current(), this.tab().key, s.slug)));
}
