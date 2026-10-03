import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AccessService, canOpenSub } from '../core/access';
import { BARANGAYS } from '../core/barangays';
import { CLUSTERS, tabByKey } from '../core/nav';
import { PageData } from '../core/page-data';
import { Icon, initials } from '../core/ui';

/** Sidebar, top bar and the page outlet. The sidebar lists only what the current person was given. */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, Icon],
  template: `
    <a class="skip" href="#main">Skip to content</a>
    <div class="shell">
      <nav class="side" [class.open]="menuOpen()" id="side" aria-label="Portal sections">
        <a class="brand" routerLink="/">
          <img src="img/seal.png" alt="Seal of the Municipality of Milagros" width="40" height="40" />
          <span><b>Milagros Admin</b><small>Milagros, Masbate</small></span>
        </a>
        @for (c of clusters(); track c.label) {
          <div class="cluster">
            <button type="button" class="cluster-head" (click)="toggle(c.label)" [attr.aria-expanded]="c.open">
              <span>{{ c.label }}</span><app-icon [name]="c.open ? 'down' : 'chevron'" [size]="12" />
            </button>
            @if (c.open) {
              @for (t of c.tabs; track t.key) {
                <a class="tab" [class.active]="t.key === activeTab()" [routerLink]="['/', t.key, t.first]" [attr.aria-current]="t.key === activeTab() ? 'page' : null">
                  <app-icon [name]="t.icon" /><span>{{ t.label }}</span>
                </a>
                @if (t.key === activeTab()) {
                  <ul>
                    @for (s of t.subs; track s.slug) {
                      <li><a [routerLink]="['/', t.key, s.slug]" [class.active]="s.slug === activeSub()">{{ s.label }}</a></li>
                    }
                  </ul>
                }
              }
            }
          </div>
        }
        <p class="side-note"><app-icon name="shield" /> <span>You see only the tabs, sub functions and barangays given to you in Access control.</span></p>
      </nav>

      <div class="main">
        <header class="top">
          <button type="button" class="menu" (click)="menuOpen.set(!menuOpen())" [attr.aria-expanded]="menuOpen()" aria-controls="side"><app-icon [name]="menuOpen() ? 'x' : 'layout'" />Menu</button>
          <div class="crumbs">
            <span>{{ crumb().cluster }}</span><app-icon name="chevron" [size]="14" /><span>{{ crumb().tab }}</span>
            @if (crumb().sub) { <app-icon name="chevron" [size]="14" /><b>{{ crumb().sub }}</b> }
          </div>
          <label class="field">
            <span class="sr-only">Barangay filter</span>
            <app-icon name="pin" [size]="16" />
            <select [value]="access.scopeFilter()" (change)="access.scopeFilter.set($any($event.target).value)">
              <option value="ALL">{{ scopeAll() }}</option>
              @for (b of barangays(); track b) { <option [value]="b">Brgy. {{ b }}</option> }
            </select>
          </label>
          <form class="gsearch" role="search" (submit)="search($event, box.value)">
            <label class="sr-only" for="gsearch">Search the portal</label>
            <app-icon name="search" [size]="16" />
            <input #box id="gsearch" type="search" placeholder="Search pages and records" />
          </form>
          @if (canSeeQueue()) {
            <a class="bell" routerLink="/dashboard/my-work-queue" [attr.aria-label]="waiting() + ' records waiting in my work queue'">
              <app-icon name="bell" />@if (waiting()) { <span>{{ waiting() }}</span> }
            </a>
          }
          @if (access.signedIn()?.superAdmin) {
            <label class="field viewas">
              <span class="sr-only">View the portal as</span>
              <span class="avatar tone-navy">{{ myInitials() }}</span>
              <select [value]="access.current().id" (change)="viewAs($any($event.target).value)">
                @for (p of access.all(); track p.id) { <option [value]="p.id">{{ p.name }} · {{ p.role }}</option> }
              </select>
            </label>
          } @else {
            <div class="me"><span class="avatar tone-navy">{{ myInitials() }}</span><div><b>{{ access.current().name }}</b><small>{{ access.current().role }}</small></div></div>
          }
          <button type="button" class="btn small" (click)="signOut()">Sign out</button>
        </header>
        @if (access.viewingAs()) {
          <p class="viewing" role="status">You are viewing the portal as {{ access.current().name }}. <button type="button" (click)="viewAs(access.signedIn()!.id)">Back to my own view</button></p>
        }
        <main id="main" tabindex="-1"><router-outlet /></main>
      </div>
    </div>
  `,
  styles: `
    .gsearch { position: relative; display: flex; align-items: center; flex: 1 1 200px; max-width: 300px; color: var(--muted); } .gsearch app-icon { position: absolute; left: 12px; }
    .gsearch input { width: 100%; min-height: 44px; padding: 0 12px 0 36px; border-radius: 12px; border: 1px solid #e2e8f0; background: var(--paper); color: var(--ink); font-size: 13px; }
    .bell { position: relative; width: 44px; height: 44px; border-radius: 12px; border: 1px solid #e2e8f0; color: var(--text); display: flex; align-items: center; justify-content: center; }
    .bell span { position: absolute; top: 4px; right: 4px; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 9px; background: var(--gold); color: var(--ink); font-size: 11px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .me { display: flex; align-items: center; gap: 10px; } .me b { display: block; font-size: 13px; font-weight: 500; } .me small { font-size: 12px; color: var(--muted); }
    .viewing { padding: 10px 28px; background: var(--gold-50); color: var(--gold-800); font-size: 13px; } .viewing button { min-height: 32px; border: 0; background: transparent; color: var(--blue); font-size: 13px; text-decoration: underline; cursor: pointer; }

    .skip { position: absolute; left: -9999px; } .skip:focus { left: 12px; top: 12px; z-index: 10; padding: 10px 14px; border-radius: 10px; background: var(--white); }
    .shell { min-height: 100vh; display: flex; flex-wrap: wrap; align-items: stretch; }
    .side { flex: 1 1 248px; max-width: 280px; padding: 20px 14px 24px; background: var(--navy); color: var(--white); display: flex; flex-direction: column; gap: 6px; }
    .brand { display: flex; align-items: center; gap: 12px; padding: 0 8px 18px; text-decoration: none; color: var(--white); }
    .brand img { border-radius: 50%; background: var(--white); padding: 2px; }
    .brand span { display: flex; flex-direction: column; gap: 1px; } .brand b { font-size: 15px; font-weight: 600; } .brand small { font-size: 12px; color: var(--blue-300); }
    .cluster { display: flex; flex-direction: column; gap: 2px; margin-bottom: 6px; }
    .cluster-head { min-height: 32px; display: flex; align-items: center; justify-content: space-between; padding: 0 10px; border: 0; background: transparent; color: var(--blue-300); font-size: 11px; font-weight: 500; letter-spacing: 1.1px; text-transform: uppercase; cursor: pointer; }
    .tab { min-height: 44px; display: flex; align-items: center; gap: 12px; padding: 0 10px; border-radius: 10px; text-decoration: none; font-size: 14px; color: var(--blue-100); transition: background .15s ease, color .15s ease; }
    .tab app-icon { color: var(--blue-300); }
    .tab:hover { background: var(--navy-800); color: var(--white); }
    .tab.active { background: var(--navy-700); color: var(--white); font-weight: 500; } .tab.active app-icon { color: var(--gold); }
    ul { list-style: none; margin: 2px 0 8px 19px; padding: 0 0 0 14px; border-left: 1px solid var(--navy-600); display: flex; flex-direction: column; gap: 1px; }
    li a { display: flex; align-items: center; min-height: 36px; padding: 0 10px; border-radius: 8px; text-decoration: none; font-size: 13px; color: var(--blue-200); transition: background .15s ease; }
    li a:hover { background: var(--navy-800); color: var(--white); } li a.active { background: var(--navy-800); color: var(--white); font-weight: 500; }
    .side-note { margin: 14px 4px 0; padding: 14px; border-radius: 14px; background: var(--navy-800); display: flex; gap: 10px; font-size: 12px; line-height: 1.55; color: var(--blue-200); } .side-note app-icon { color: var(--gold); }
    .main { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; }
    .top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 12px 28px; background: var(--white); border-bottom: 1px solid var(--line); }
    .crumbs { flex: 1 1 220px; display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); } .crumbs b { color: var(--ink); font-weight: 500; }
    .field { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; border-radius: 12px; border: 1px solid var(--blue-100); background: var(--blue-50); color: var(--blue-800); }
    .field select { border: 0; background: transparent; color: inherit; font-size: 13px; font-weight: 500; min-height: 40px; max-width: 240px; cursor: pointer; }
    .viewas { border-color: #e2e8f0; background: var(--white); color: var(--ink); padding-left: 6px; }
    .menu { display: none; min-height: 44px; padding: 0 12px; border-radius: 12px; border: 1px solid #e2e8f0; background: var(--white); color: var(--ink); font-size: 14px; align-items: center; gap: 8px; cursor: pointer; }
    @media (max-width: 760px) {
      .side { display: none; max-width: none; flex-basis: 100%; }
      .side.open { display: flex; }
      .menu { display: inline-flex; }
      .top { padding: 12px 16px; }
      .field select { max-width: 180px; }
      main { padding: 16px 16px 40px; }
    }
    main { padding: 24px 28px 48px; display: flex; flex-direction: column; gap: 18px; } main:focus { outline: none; }
  `,
})
export class Shell {
  protected readonly access = inject(AccessService);
  private readonly router = inject(Router);
  private readonly shut = signal<Record<string, boolean>>({});
  protected readonly menuOpen = signal(false);
  private readonly url = toSignal(
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => { this.menuOpen.set(false); return this.router.url; }), startWith(this.router.url)),
    { initialValue: this.router.url },
  );
  private readonly segments = computed(() => this.url().split('?')[0].split('/').filter(Boolean));
  protected readonly activeTab = computed(() => this.segments()[0] ?? 'dashboard');
  protected readonly activeSub = computed(() => this.segments()[1] ?? 'overview');

  protected readonly clusters = computed(() => {
    const me = this.access.current();
    return CLUSTERS.map((label) => ({
      label,
      open: !this.shut()[label],
      tabs: this.access.tabs().filter((t) => t.cluster === label).map((t) => {
        const subs = t.subs.filter((s) => canOpenSub(me, t.key, s.slug));
        return { key: t.key, label: t.label, icon: t.icon, subs, first: subs[0]?.slug ?? t.subs[0].slug };
      }),
    })).filter((c) => c.tabs.length);
  });

  protected readonly crumb = computed(() => {
    const t = tabByKey(this.activeTab());
    return { cluster: t?.cluster ?? 'Overview', tab: t?.label ?? 'Dashboard', sub: t?.subs.find((s) => s.slug === this.activeSub())?.label ?? '' };
  });

  /** The barangays this person may filter to: their own scope, or all 27. */
  protected readonly barangays = computed(() => {
    const scope = this.access.current().scope;
    return scope === 'lgu' || this.access.current().superAdmin ? BARANGAYS.map((b) => b.name) : scope;
  });
  protected readonly scopeAll = computed(() => {
    const n = this.barangays().length;
    return n === BARANGAYS.length ? 'Whole LGU · 27 barangays' : 'My ' + n + (n === 1 ? ' barangay' : ' barangays');
  });
  protected readonly myInitials = computed(() => initials(this.access.current().name));

  protected toggle(label: string) {
    this.shut.update((s) => ({ ...s, [label]: !s[label] }));
  }

  private readonly data = inject(PageData);
  protected readonly canSeeQueue = computed(() => canOpenSub(this.access.current(), 'dashboard', 'my-work-queue'));
  protected readonly waiting = computed(() => (this.canSeeQueue() ? this.data.workQueue().filter((r) => r.canAct).length : 0));

  protected search(event: Event, q: string) {
    event.preventDefault();
    if (q.trim()) void this.router.navigate(['/search'], { queryParams: { q: q.trim() } });
  }

  protected signOut() {
    this.access.signOut();
    void this.router.navigateByUrl('/sign-in');
  }

  protected viewAs(id: string) {
    this.access.viewAs(id);
    void this.router.navigateByUrl('/');
  }
}
