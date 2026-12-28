import { Component, OnDestroy, OnInit, computed, effect, inject, input, output } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GroupBar } from '../core/group-bar';
import { MENU_LINK } from '../core/menu-link';
import { Tab } from '../core/nav';
import { ChipRow, Icon } from '../core/ui';
import { AccessTabs } from './access-tabs';
import { PageGuide } from './page-guide';
import { WhoDoes } from './who-does';
import { PAGE_GUIDES } from '../core/page-guides';

export interface BannerFigure {
  value: string;
  label: string;
  tone?: 'danger' | 'warning' | 'info';
  /** UI review FE-07: the value is words for a figure nobody has reported ("Not counted yet"), set small and muted. */
  missing?: boolean;
  /** FI-19 (24 Dec 2026): the list that figure counts, so the value opens it. Give it only when the person can open it. */
  link?: string | string[];
  query?: Record<string, string> | null;
}

/** The top of every sub function page: banner and four figures. */
@Component({
  selector: 'app-page-frame',
  imports: [ChipRow, Icon, NgTemplateOutlet, AccessTabs, RouterLink, PageGuide, WhoDoes],
  template: `
    <!-- One projection slot, shown by whichever banner renders (a second <ng-content> would take the content away). -->
    <ng-template #inBannerSlot><ng-content select="[inBanner]" /></ng-template>
    <ng-template #besideTabsSlot><ng-content select="[besideTabs]" /></ng-template>
    <!-- Kim, 23 Dec 2026: an "i" beside the title opens a short step-by-step tutorial about the page (core/page-guides.ts).
         28 Dec 2026: the two people beside it open who can do what on the page (who-does.ts). -->
    <ng-template #infoBtn let-dark="dark">@if (hasGuide()) {<button type="button" class="info" [class.dark]="dark" (click)="guide.show($event.currentTarget)" [attr.aria-label]="'About ' + title()" title="About this page"><app-icon name="info" [size]="20" /></button>}@if (who.any()) {<button type="button" class="info" [class.dark]="dark" (click)="who.show()" [attr.aria-label]="'Who can do what on ' + title()" title="Who can do what here"><app-icon name="users" [size]="20" /></button>}</ng-template>
    @if (plain()) {
      <!-- UX-10: the Dashboard opens with its urgent task, so its head is a plain row, not a second green banner. -->
      <div class="plainhead"><h1>{{ title() }}</h1><ng-container [ngTemplateOutlet]="infoBtn" [ngTemplateOutletContext]="{ dark: true }" />@if (label()) { <span class="pill plain tone-brand-soft">{{ label() }}</span> }@if (desc()) { <p class="muted">{{ desc() }}</p> }</div>
    } @else if (board()) {
    <!-- FE-01, the sub-tab boards: text, then chips and actions under it; the key figures are white cards in the banner. -->
    <section class="banner board rise" [class.steady]="steady()">
      <svg class="rings" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle class="halo" cx="560" cy="10" r="190" />
        <circle class="halo" cx="560" cy="10" r="120" />
      </svg>
      <span class="chip"><app-icon [name]="icon() || tab().icon" [size]="24" /></span>
      <div class="btext">
        <div class="ttl"><h1>{{ title() }}</h1><ng-container [ngTemplateOutlet]="infoBtn" /></div>
        <p>{{ desc() }}</p>
        @if (asks()) { <p class="asks">{{ asks() }}</p> }
        <div class="bact">
          @if (chip()) { <span class="pill plain alert">{{ chip() }}</span> }
          @if (label() && !pillAfter()) { <span class="pill plain on-brand">{{ label() }}</span> }
          <ng-container [ngTemplateOutlet]="inBannerSlot" />
          @if (label() && pillAfter()) { <span class="pill plain on-brand">{{ label() }}</span> }
        </div>
      </div>
      @if (figures().length) {
        <dl class="bfigs" aria-label="Key figures">
          @for (f of figures(); track f.label) { <div class="bfig" [class]="'bfig' + (f.tone ? ' fig-' + f.tone : '')"><dt>{{ f.label }}</dt><dd [class.nc]="f.missing">@if (f.link) {<a [routerLink]="f.link" [queryParams]="f.query ?? null" [attr.aria-label]="f.value + ' ' + f.label">{{ f.value }}</a>} @else {<ng-container>{{ f.value }}</ng-container>}</dd></div> }
        </dl>
      }
      <ng-content select="[bannerAside]" />
    </section>
    } @else {
    <section class="banner rise">
      <svg class="rings" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle class="halo" cx="560" cy="10" r="190" />
        <circle class="halo" cx="560" cy="10" r="120" />
        <path class="wave" d="M0 214 C 120 176, 230 240, 350 204 S 520 192, 600 218 L 600 240 L 0 240 Z" />
      </svg>
      <span class="chip"><app-icon [name]="tab().icon" [size]="24" /></span>
      <div class="stack" style="flex: 1 1 var(--title, 320px); gap: var(--s-1)">
        <div class="ttl"><h1>{{ title() }}</h1><ng-container [ngTemplateOutlet]="infoBtn" /></div>
        <p>{{ desc() }}</p>
      </div>
      <div class="wrap" style="gap: var(--s-2); align-items: center">
        @if (chip()) { <span class="pill plain on-brand">{{ chip() }}</span> }
        @if (label() && !pillAfter()) { <span class="pill plain on-brand">{{ label() }}</span> }
        <ng-container [ngTemplateOutlet]="inBannerSlot" />
        @if (label() && pillAfter()) { <span class="pill plain on-brand">{{ label() }}</span> }
        @if (action()) {
          <button type="button" class="btn gold" (click)="act.emit()" [attr.aria-expanded]="actionExpanded()" [attr.aria-controls]="actionControls() || null">{{ action() }}</button>
        }
      </div>
    </section>
    }

    <ng-content select="[afterBanner]" />
    <!-- FE-16/FE-17 (owner): no row of sub-function pills. It repeated the sidebar, which lists every page of the
         section the person can open (Sakuna's grouped pages keep the shell's group tabs). -->
    <!-- One bar per page (owner, 17 Dec 2026: "some can be compacted in one row"): the Access control tabs and the
         page's own filters or search (projected with besideTabs) share one row, filters at its right end. -->
    <!-- One person page (owner, 18 Dec 2026): a page that works on one person's access (their extra access, office
         assignments, contacts area) opens from that person in Admin users and leads back to them, with no tabs. -->
    @if (backTo(); as b) {
      <div class="viewrow"><a class="pback" [routerLink]="b.link" [queryParams]="b.query ?? null"><app-icon name="back" [size]="16" />{{ b.label }}</a><ng-container [ngTemplateOutlet]="besideTabsSlot" /></div>
    } @else if (tab().key === 'access' && ['roles', 'admin-users', 'permissions', 'audit-log'].includes(active())) {
      <div class="viewrow"><app-access-tabs [section]="active()" /><ng-container [ngTemplateOutlet]="besideTabsSlot" /></div>
    } @else if (groupRow(); as row) {
      <div class="viewrow">
        <nav class="grouptabs segbar" appChipRow [attr.aria-label]="row.label + ' sections'">
          @for (t of row.tabs; track t.path) {
            <a [routerLink]="t.path" [info]="menuLink" [attr.aria-current]="t === row.current ? 'page' : null">{{ t.label }}@if (tabCounts()[t.path]) { · {{ tabCounts()[t.path] }}}</a>
          }
        </nav>
        <ng-container [ngTemplateOutlet]="besideTabsSlot" />
      </div>
    } @else {
      <ng-container [ngTemplateOutlet]="besideTabsSlot" />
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
    <!-- Last, so it never comes between the banner and what a page puts under it; it takes no room. -->
    <app-page-guide #guide [page]="guidePage" [title]="title()" />
    <app-who-does #who [button]="false" [tab]="tab().key" [page]="active()" [title]="title()" />
  `,
  styles: `:host { display: flex; flex-direction: column; gap: var(--s-3); }
    .ttl { display: flex; align-items: center; gap: var(--s-2); min-width: 0; }
    /* Kim, 23 Dec 2026: one circle only, the icon's own; the button around it has no fill or ring. */
    .info { flex: none; display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--white); opacity: .85; cursor: pointer; transition: opacity 160ms ease, transform 160ms cubic-bezier(.23, 1, .32, 1); }
    .info:hover { opacity: 1; }
    .info:active { transform: scale(.94); }
    .info.dark { color: var(--brand-700); }
    .pback { display: inline-flex; align-items: center; gap: var(--s-1); min-height: var(--ctl-sm); font-size: var(--fs-sm); font-weight: 500; color: var(--brand-700); text-decoration: none; }
    .pback:hover { text-decoration: underline; }
    .plainhead { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); } .plainhead h1 { font-size: var(--fs-2xl); font-weight: 600; letter-spacing: -.4px; } .plainhead p { flex: 1 1 100%; font-size: var(--fs-sm); }
    /* Overviews on a phone: the main action is a full-width white pill under the text (OVERVIEW-SPEC §3). */
    .banner.board { align-items: center; gap: var(--s-4) var(--s-5); padding: var(--s-6) var(--s-6); }
    .board .chip { align-self: center; }
    /* A board with a button beside its figures may give its short text less room, so all stay on one row (--btext). */
    .board .btext { flex: 1000 1 var(--btext, 360px); min-width: 0; display: flex; flex-direction: column; gap: var(--s-1); }
    .board .btext p { max-width: 46rem; }
    .board .bact { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-top: var(--s-2); }
    /* Pages that share one banner (the relief tabs) keep its height whether or not the page puts a button in it, so the tabs under it never move. */
    .board.steady .bact { min-height: var(--ctl); }
    .board:not(.steady) .bact:empty { display: none; }
    .board .pill.alert { background: var(--gold); color: var(--ink); font-weight: 500; }
    /* On a line of their own (a middle-wide window) the figures share its whole width; beside the text they keep their size (29 Dec 2026: a third of the green top stood empty). */
    .bfigs { flex: 1 1 auto; display: flex; flex-wrap: wrap; gap: var(--s-2); margin: 0; }
    .bfig { flex: 1 1 auto; min-width: 120px; padding: var(--s-2) var(--s-3); border-radius: var(--r-lg); background: var(--white); color: var(--ink); box-shadow: var(--shadow-card-on-brand); display: flex; flex-direction: column-reverse; }
    .bfig dd { margin: 0; font-size: var(--fs-xl); font-weight: 600; letter-spacing: -.4px; font-variant-numeric: tabular-nums; }
    .bfig dt { font-size: var(--fs-xs); color: var(--muted); }
    .bfig dd.nc { font-size: var(--fs-sm); font-weight: 400; letter-spacing: 0; color: var(--muted); }
    .bfig dd a { color: inherit; text-decoration: underline; text-decoration-thickness: from-font; text-underline-offset: .15em; }
    .bfig dd a:hover { text-decoration-thickness: .1em; }
    /* Walkthrough (23 Dec 2026): the tones are fig-*, so "info" no longer picks up the round info button's style. */
    .bfig.fig-danger { background: var(--rose-50); } .bfig.fig-danger dd, .bfig.fig-danger dt { color: var(--rose); }
    .bfig.fig-warning { background: var(--gold-50); } .bfig.fig-warning dd, .bfig.fig-warning dt { color: var(--gold-800); }
    .bfig.fig-info { background: var(--processing-50); } .bfig.fig-info dd, .bfig.fig-info dt { color: var(--processing-700); }
    @media (max-width: 480px) { :host(.ov) .banner > .wrap { flex: 1 1 100%; } :host(.ov) .banner .btn.gold { flex: 1 1 100%; justify-content: center; } }
    /* UI review FE-12 (3 Dec 2026): on a phone the banner keeps its title and buttons; the description goes, and the
       figures are compact tiles. Look check P2 (25 Dec 2026): two in a row; in one row that scrolled sideways the last
       ones were out of sight and nothing showed it. */
    @media (max-width: 600px) {
      .board .btext p:not(.asks), .banner .stack > p { display: none; }
      /* Without a button in it, the row kept for one was an empty strip under the title (26 Dec 2026). */
      .board.steady .bact:empty { display: none; }
      /* The title stands beside its icon here too; the icon had a line of its own on every phone. */
      .banner { --title: 12rem; }
      .bfigs { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .bfig { min-width: 0; min-height: calc(var(--s-8) + var(--s-4)); justify-content: flex-end; } .bfig:last-child:nth-child(odd) { grid-column: 1 / -1; }
      .bfig dd { font-size: var(--fs-lg); }
    }`,
  host: { '[class.ov]': 'actionExpanded() !== null' },
})
export class PageFrame implements OnInit, OnDestroy {
  private readonly bar = inject(GroupBar);
  protected readonly tabCounts = this.bar.counts;
  protected readonly menuLink = MENU_LINK;
  /** The open Sakuna or Residents group's tabs, when this banner is the one that draws them (core/group-bar.ts). */
  protected readonly groupRow = computed(() => (this.bar.owner() === this ? this.bar.row() : null));
  ngOnInit() {
    this.bar.claim(this);
  }
  /**
   * Owner, 19 Dec 2026 ("all aligns to each other"): on Access control pages the browser tab says what the heading says
   * (a person's Offices page was "Office assignments", What they can do was "Permissions"). Set after the router's own title.
   */
  private readonly titles = inject(Title);
  private readonly sameTitle = effect(() => {
    if (this.tab().key !== 'access') return;
    const t = this.title() + ' · Milagros Admin';
    setTimeout(() => this.titles.setTitle(t));
  });
  ngOnDestroy() {
    this.bar.release(this);
  }
  readonly tab = input.required<Tab>();
  /** The person this page works on, and the way back to them in Admin users (replaces the tab row). */
  readonly backTo = input<{ label: string; link: string; query?: Record<string, string> } | null>(null);
  readonly active = input.required<string>();
  readonly title = input.required<string>();
  readonly desc = input.required<string>();
  /** Board pages: whom to ask for what this person can't do here. Unlike the description it stays on a phone. */
  readonly asks = input('');
  readonly stats = input<string[][]>([]);
  readonly action = input('');
  /** True on pages that show the server's records (API mode) rather than sample data. */
  readonly live = input(false);
  readonly act = output<void>();
  /** Overrides the data pill ("Test data" when every reply on an overview is test data). */
  readonly pill = input('');
  /** The data pill. A page with the server's records says nothing (26 Dec 2026: "Live data" told staff nothing); sample pages say so. */
  protected readonly label = computed(() => this.pill() || (this.live() ? '' : 'Sample data'));
  /** A plain heading row instead of the green banner (the Dashboard, whose first banner is the urgent task). */
  readonly plain = input(false);
  /** An extra pill before the data pill, e.g. "Active event: …". */
  readonly chip = input('');
  /** When the action opens a panel (an overview's Export): whether it is open, and the panel's id. */
  readonly actionExpanded = input<boolean | null>(null);
  readonly actionControls = input('');
  /** FE-01: the sub-tab board banner (figures inside, no sub-pill row: the boards use the side navigation). */
  readonly board = input(false);
  /** The data pill after the page's own pills: the risk profile (risk, validation, then data) and Help & FAQ (In the app, then data). */
  readonly pillAfter = input(false);
  /** Board banner figures: white cards, value over label. `tone` tints the card (danger, warning, info). */
  readonly figures = input<BannerFigure[]>([]);
  /** Board banner icon, when it is not the tab's. */
  readonly icon = input('');
  /** A board shared by several pages: the button row keeps one height with or without buttons, so what is under it never moves. */
  readonly steady = input(false);
  /**
   * The page's address, which picks its tutorial (core/page-guides.ts). Not the sidebar key: several pages share one
   * (a registry, its new-record form and its reports all light up Resident registry).
   */
  protected readonly guidePage = (inject(ActivatedRoute, { optional: true })?.snapshot?.pathFromRoot ?? [])
    .flatMap((r) => r?.url ?? [])
    .map((u) => u.path)
    .join('/');
  /** Whether this page has a tutorial behind an "i". */
  protected readonly hasGuide = computed(() => !!PAGE_GUIDES[this.guidePage]?.length);
}
