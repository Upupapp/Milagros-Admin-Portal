import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  ChildrenOutletContexts,
  NavigationEnd,
  NavigationSkipped,
  NavigationSkippedCode,
  NavigationStart,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AccessService, canOpenChats, canOpenSub } from '../core/access';
import type { ChatSample } from '../core/chat-sample';
import { BARANGAYS } from '../core/barangays';
import { Clock } from '../core/clock';
import { displayLabel } from '../core/display-text';
import { ListPlaces } from '../core/list-places';
import { CLUSTERS, tabByKey } from '../core/nav';
import { canOpenOverview, isOverviewTab } from '../core/overview';
import { PinnedDisasters } from '../core/disasters-api';
import { Mode, SAKUNA_FAQ_ENTRY, groupOfUrl, sakunaEntries, tabOfUrl, visibleTabs, visibleTools } from '../core/sakuna-groups';
import { RecordTab, residentEntries, residentGroupOfUrl } from '../core/resident-groups';
import { GroupBar } from '../core/group-bar';
import { MENU_LINK, fromMenu, openAfresh } from '../core/menu-link';
import { feesInServices, hiddenInNav } from '../core/guards';
import { NavHistory } from '../core/nav-history';
import { Hit } from '../core/search';
import { SearchService } from '../core/search-service';
import { ASKING_PORTAL } from '../core/stale-build';
import { ChipRow, Icon, initials } from '../core/ui';
import { describeError } from '../core/api-client';
import { bringInto, cutOff } from './menu-scroll';
import { NotificationBell } from './notification-bell';
import { returnTo } from './return-place';
import { ToastHost } from './toasts';
import { BoxLimits } from '../core/box-limit';
import { Toasts } from '../core/toast';

/** A page that takes longer than this to arrive is said to be on its way; a change of filter ends within it. */
const OPENING_AFTER_MS = 500;

/** Sidebar, top bar and the page outlet. The sidebar lists only what the current person was given. */
@Component({
  selector: 'app-shell',
  host: { '(document:keydown)': 'shortcut($event)' },
  imports: [RouterOutlet, RouterLink, ChipRow, Icon, NotificationBell, ToastHost],
  template: `
    <a class="skip" href="#main" (click)="skipToPage($event)">Skip to content</a>
    <div class="shell">
      <nav class="side" [class.open]="menuOpen()" id="side" aria-label="Portal sections" (click)="picked($event)">
        <div class="sidetop" [class.cut]="cut().above">
          <a class="brand" routerLink="/">
            <img src="img/seal.png" alt="Seal of the Municipality of Milagros" width="40" height="40" />
            <span><b>Milagros Admin</b><small>Milagros, Masbate</small></span>
          </a>
          <!-- Only while the menu is folded (1000 px and under) and open over the page. -->
          <button #menuShut type="button" class="shutmenu" (click)="closeMenu()"><app-icon name="x" [size]="16" />Close<span class="sr-only"> menu</span></button>
        </div>
        <div #sideList class="sidelist"><div class="sideall">
        @for (c of clusters(); track c.label) {
          <div class="cluster">
            <button type="button" class="cluster-head" (click)="toggle(c.label)" [attr.aria-expanded]="c.open">
              <span>{{ c.label }}</span><app-icon [name]="c.open ? 'down' : 'chevron'" [size]="12" />
            </button>
            @if (c.open) {
              @for (t of c.tabs; track t.key) {
                <a class="tab" [class.active]="t.key === activeTab()" [routerLink]="t.firstPath" [info]="menuLink" [attr.aria-current]="t.key === activeTab() ? 'page' : null">
                  <app-icon [name]="t.icon" /><span>{{ t.label }}</span>
                </a>
                @if (t.key === activeTab()) {
                  <ul>
                    @for (s of t.links; track s.key) {
                      <li [class.pin]="!!s.pin" [class.more]="!!s.more"><a [routerLink]="s.path" [info]="menuLink" [class.active]="s.key === activeEntry()" [attr.aria-current]="s.key === activeEntry() ? 'page' : null" [attr.title]="s.pin ? s.label : null">@if (s.pin) { <span [class]="'pdot ' + s.pin" aria-hidden="true"></span> }<span class="lbl">{{ s.label }}</span>@if (s.pin) { <span class="sr-only">, {{ s.pin === 'active' ? 'active' : 'monitoring' }}</span> }@if (s.count) { <span class="ncount" aria-hidden="true">{{ s.count }}</span><span class="sr-only">, {{ s.count }} open</span> }</a></li>
                    }
                  </ul>
                }
              }
            }
          </div>
        }
        </div></div>
        <!-- 25 Dec 2026: the menu stays in place and its list scrolls inside it. This line has its own room under the list,
             so it never covers a link. It is for the mouse: by keyboard the list follows the focused link, and a press here
             leaves the focus where it was. -->
        <button type="button" class="morebelow" tabindex="-1" aria-hidden="true" [class.on]="cut().below" (mousedown)="$event.preventDefault()" (click)="menuDown()">More below<app-icon name="down" [size]="12" /></button>
      </nav>
      @if (menuOpen()) { <div class="shade" aria-hidden="true" (click)="closeMenu()"></div> }

      <div class="main" (focusin)="pageFocused()">
        <header class="top">
          <button #menuButton type="button" class="menu" (click)="menuOpen() ? closeMenu() : openMenu()" [attr.aria-expanded]="menuOpen()" aria-controls="side"><app-icon name="list" />Menu</button>
          <!-- FE-16 (owner, 13 Nov): no breadcrumb trail; the page names itself and the sidebar marks where it is. -->
          <span class="grow"></span>
          <!-- A tab with no barangay data has nothing to filter, so the selector steps aside. -->
          @if (lguWide()) {
            <span class="field" style="padding-right: var(--s-3)" title="This tab applies to the whole LGU"><app-icon name="pin" [size]="16" /><span style="font-size: var(--fs-sm); font-weight: 500">Whole LGU</span></span>
          } @else {
          <label class="field">
            <span class="sr-only">Barangay filter</span>
            <app-icon name="pin" [size]="16" />
            <select [value]="access.scopeFilter()" (change)="access.scopeFilter.set($any($event.target).value)">
              <option value="ALL">{{ scopeAll() }}</option>
              @for (b of barangays(); track b) { <option [value]="b" [selected]="b === access.scopeFilter()">Brgy. {{ b }}</option> }
            </select>
          </label>
          }
          <form class="gsearch" role="search" (submit)="search($event, box.value)">
            <label class="sr-only" for="gsearch">Search the portal</label>
            <app-icon name="search" [size]="16" />
            <input #box id="gsearch" type="search" placeholder="Search (Ctrl K)" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="gsuggest" [attr.aria-expanded]="open()" [attr.aria-activedescendant]="active() >= 0 ? 'gs-' + active() : null"
              [value]="typed()" (input)="typed.set(box.value); active.set(-1); open.set(true); searchSvc.askRecords(box.value)" (focus)="open.set(true)" (blur)="closeSoon()" (keydown)="key($event, box)" />
            @if (open() && (suggestions().length || (!typed() && searchSvc.recent().length))) {
              <ul id="gsuggest" class="suggest" role="listbox" aria-label="Suggestions">
                @if (!typed()) {
                  @for (r of searchSvc.recent(); track r; let i = $index) {
                    <li [id]="'gs-' + i" role="option" [attr.aria-selected]="i === active()" [class.act]="i === active()" (mousedown)="pickRecent(r, box)"><app-icon name="clock" [size]="16" /><span><b>{{ r }}</b><small>Recent search</small></span></li>
                  }
                } @else {
                  @for (h of suggestions(); track $index; let i = $index) {
                    <li [id]="'gs-' + i" role="option" [attr.aria-selected]="i === active()" [class.act]="i === active()" (mousedown)="pickHit(h, box)"><app-icon [name]="h.icon" [size]="16" /><span><b>{{ h.title }}</b><small>{{ h.subtitle }}</small></span></li>
                  }
                  <li class="all" [id]="'gs-' + suggestions().length" role="option" [attr.aria-selected]="active() === suggestions().length" [class.act]="active() === suggestions().length" (mousedown)="search($event, box.value)">See all results for "{{ typed() }}"</li>
                }
              </ul>
            }
          </form>
          <!-- Live test (19 Dec 2026): every staff member has the bell for their own notices; work-queue rows only with My work queue. -->
          <app-notification-bell />
          @if (canSeeChats()) {
            <!-- FE-12: request chats, beside the work queue bell as in the app; the count is unread resident messages. -->
            <a class="bell" routerLink="/chats" [attr.aria-label]="chatUnread() ? chatUnread() + ' unread messages in request chats' : 'Request chats'" [title]="chatUnread() ? chatUnread() + ' unread in request chats' : 'Request chats'">
              <app-icon name="chat" />@if (chatUnread()) { <span>{{ chatUnread() }}</span> }
            </a>
          }
          <!-- Owner (17 Dec 2026): no "view the portal as" dropdown on the account pill; everyone sees their own name and role. -->
          <div class="me" [title]="access.current().name + ' · ' + access.current().role"><span class="avatar tone-brand">{{ myInitials() }}</span><div class="who"><b>{{ access.current().name }}</b>@if (access.current().role !== access.current().name) { <small>{{ access.current().role }}</small> }</div></div>
          <button type="button" class="btn small" (click)="signOut()">Sign out</button>
        </header>
        @if (access.viewingAs()) {
          <p class="viewing" role="status">You are viewing the portal as {{ access.current().name }}. <button type="button" (click)="viewAs(access.signedIn()!.id)">Back to my own view</button></p>
        }
        @if (viewError()) { <p class="viewing" role="alert">{{ viewError() }}</p> }
        <!-- 25 Dec 2026: the page pressed for is still on its way. The line lies over the page, so nothing moves under it. -->
        <p class="opening" role="status">@if (opening()) { <span>Opening…</span> }</p>
        <main id="main" tabindex="-1">
          <!-- Sakuna v2 (and Residents, 23 Nov 2026): one row of tabs for the open group (display only; each tab keeps its own route and permission). -->
          @if (groupRow(); as row) {
            <!-- FE-01: a board page draws the group's tabs itself, as chips under its banner; any other page with a
                 banner draws them under it too (core/group-bar.ts). Only a page with no banner gets them here. -->
            @if (!boardPage() && !bar.owner()) {
            <nav class="grouptabs segbar" appChipRow [attr.aria-label]="row.label + ' sections'">
              @for (t of row.tabs; track t.path) {
                <a [routerLink]="t.path" [info]="menuLink" [class.active]="t === row.current" [attr.aria-current]="t === row.current ? 'page' : null">{{ t.label }}</a>
              }
            </nav>
            }
          }
          <router-outlet />
          <!-- Owner, 3 Dec 2026 (approved mock-up): the practice tools sit at the bottom in Training and drills, not above the page. -->
          @if (groupRow(); as row) {
            @if (row.tools.length) {
              <!-- Owner's pick (Profiles B, 8 Dec 2026): the practice tools as one line of links at the foot. -->
              <nav class="drills" aria-label="Training and drills">
                <span class="dt">Training and drills</span><span class="dpill">Practice only</span>
                @for (t of row.tools; track t.path) {
                  <a [routerLink]="t.path" [info]="menuLink" [class.active]="t === row.current" [attr.aria-current]="t === row.current ? 'page' : null" [title]="t.note || ''">{{ t.label }}</a>
                }
              </nav>
            }
          }
        </main>
      </div>
    </div>
    <!-- Owner, 26 Nov 2026: a short toast in the lower right after an action that saved something or made a file. -->
    <app-toasts />
  `,
  styles: `
    .gsearch { position: relative; display: flex; align-items: center; flex: 1 1 160px; max-width: 220px; color: var(--muted); } .gsearch app-icon { position: absolute; left: 12px; }
    .gsearch input { width: 100%; min-height: var(--ctl); padding: 0 var(--s-2) 0 var(--s-7); border-radius: var(--r-md); border: 1px solid var(--muted); background: var(--paper); color: var(--ink); font-size: var(--fs-sm); }
    .gsearch { z-index: 5; }
    .suggest { position: absolute; top: 50px; left: 0; right: 0; min-width: 300px; margin: 0; padding: var(--s-1); list-style: none; border-radius: var(--r-lg); border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: var(--s-0); border-left: 0; }
    .suggest li { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: var(--s-1) var(--s-2); border-radius: var(--r-md); cursor: pointer; color: var(--ink); } .suggest li.act, .suggest li:hover { background: var(--brand-50); }
    .suggest app-icon { position: static; color: var(--brand); } .suggest b { display: block; font-size: var(--fs-sm); font-weight: 500; } .suggest small { font-size: var(--fs-xs); color: var(--muted); } .suggest .all { font-size: var(--fs-sm); color: var(--brand); }
    .bell { position: relative; width: var(--ctl); height: var(--ctl); border-radius: 50%; border: 1px solid var(--line); background: var(--white); box-shadow: var(--shadow-sm); color: var(--ink); display: flex; align-items: center; justify-content: center; }
    .bell span { position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--gold); color: var(--ink); font-size: var(--fs-xs); font-weight: 600; display: flex; align-items: center; justify-content: center; }
    .me { display: flex; align-items: center; gap: var(--s-2); } .me b { display: block; font-size: var(--fs-sm); font-weight: 500; } .me small { font-size: var(--fs-xs); color: var(--muted); }
    .viewing { padding: var(--s-2) var(--s-5); background: var(--gold-50); color: var(--gold-800); font-size: var(--fs-sm); } .viewing button { min-height: var(--ctl-sm); border: 0; background: transparent; color: var(--brand-700); font-size: var(--fs-sm); text-decoration: underline; cursor: pointer; }

    /* It takes no room of its own, and stays in sight however far down the page the link was. */
    .opening { position: sticky; top: var(--s-3); z-index: 40; flex: none; align-self: center; height: 0; margin: 0; pointer-events: none; }
    .opening span { display: block; width: max-content; margin-top: var(--s-3); padding: var(--s-2) var(--s-4); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); box-shadow: var(--shadow); color: var(--ink); font-size: var(--fs-sm); font-weight: 500; }

    /* Over the open menu too: the keyboard can come back to it from there. */
    .skip { position: absolute; left: -9999px; } .skip:focus { left: 12px; top: 12px; z-index: 71; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--white); }
    .shell { min-height: 100vh; display: flex; align-items: stretch; }
    /* The menu stays in place while the page scrolls, as tall as the window, so a page is only as long as its own content.
       The name on top and the line under the list keep their room; the list between them scrolls. */
    .side { flex: 0 0 264px; max-width: 264px; min-width: 0; position: sticky; top: 0; align-self: flex-start; height: 100vh; height: 100dvh; padding: var(--s-4) 0 var(--s-1); background: var(--white); color: var(--ink); border-right: 1px solid var(--line); display: flex; flex-direction: column; }
    .sidetop { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-2); padding: 0 var(--s-3); border-bottom: 1px solid transparent; } .sidetop.cut { border-bottom-color: var(--line); }
    /* The scrollbar's room is kept, so no label moves when a section opens. A focused link stops short of the edge.
       Positioned, or the words for screen readers inside it would hang below the menu and make the page longer. */
    .sidelist { position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden auto; scrollbar-width: thin; scrollbar-gutter: stable; scroll-padding-block: var(--s-6); padding: var(--s-1) var(--s-1) var(--s-1) var(--s-3); }
    .sideall { display: flex; flex-direction: column; gap: var(--s-1); }
    .morebelow { flex: none; visibility: hidden; display: flex; align-items: center; justify-content: center; gap: var(--s-1); min-height: var(--ctl-sm); margin: 0 var(--s-3); padding: 0; border: 0; border-top: 1px solid var(--line); background: transparent; color: var(--brand-700); font-size: var(--fs-xs); font-weight: 500; cursor: pointer; } .morebelow.on { visibility: visible; }
    .shutmenu { display: none; align-items: center; gap: var(--s-1); min-height: var(--ctl); padding: 0 var(--s-3); border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--white); color: var(--ink); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; }
    .brand { display: flex; align-items: center; gap: var(--s-2); padding: 0 var(--s-2) var(--s-3); text-decoration: none; color: var(--ink); }
    .brand img { border-radius: 50%; background: var(--white); padding: var(--s-0); box-shadow: var(--shadow-sm); }
    .brand span { display: flex; flex-direction: column; gap: 1px; } .brand b { font-size: var(--fs-md); font-weight: 600; } .brand small { font-size: var(--fs-xs); color: var(--muted); }
    .cluster { display: flex; flex-direction: column; gap: var(--s-0); margin-bottom: var(--s-1); }
    .cluster-head { min-height: var(--ctl-sm); display: flex; align-items: center; justify-content: space-between; padding: 0 var(--s-2); border: 0; border-radius: var(--r-sm); background: transparent; color: var(--muted); font-size: var(--fs-xs); font-weight: 500; letter-spacing: 1.1px; text-transform: uppercase; cursor: pointer; } .cluster-head:hover { color: var(--ink); }
    .tab { min-height: var(--ctl); display: flex; align-items: center; gap: var(--s-2); padding: 0 var(--s-2) 0 var(--s-1); border-radius: var(--r-pill); text-decoration: none; font-size: var(--fs-md); color: var(--text); transition: background .15s ease, color .15s ease; }
    /* The current tab's icon sits in the app's raised green disc (its bottom bar's aperture). */
    .tab app-icon { flex: none; width: var(--s-7); height: var(--s-7); border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--muted); transition: background .2s cubic-bezier(.2, .7, .2, 1), color .2s ease, box-shadow .2s ease; }
    .tab:hover { background: var(--brand-wash); color: var(--ink); } .tab:hover app-icon { color: var(--brand); }
    .tab.active { background: var(--brand-50); color: var(--brand-700); font-weight: 500; } .tab.active app-icon { background: var(--brand); color: var(--white); }
    ul { list-style: none; margin: var(--s-1) 0 var(--s-2) var(--s-5); padding: 0 0 0 var(--s-3); border-left: 1px solid var(--brand-100); display: flex; flex-direction: column; gap: 1px; }
    li a { display: flex; align-items: center; min-height: var(--ctl-sm); padding: 0 var(--s-3); border-radius: var(--r-pill); text-decoration: none; font-size: var(--fs-sm); color: var(--muted); transition: background .15s ease, color .15s ease; }
    li.pin a { gap: var(--s-2); padding-left: var(--s-5); font-size: var(--fs-xs); }
    /* A pinned disaster is one line, its full name in the tooltip; the count sits at the end of Disasters (designer, 9 Dec 2026). */
    li a .lbl { min-width: 0; } li.pin a .lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ncount { margin-left: auto; min-width: var(--s-5); padding: 0 var(--s-1); border-radius: var(--r-pill); background: var(--slate-50); color: var(--slate); font-size: var(--fs-xs); font-weight: 500; text-align: center; }
    li.more a { padding-left: var(--s-5); font-size: var(--fs-xs); font-weight: 500; color: var(--brand-700); }
    .pdot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--rose); } .pdot.monitoring { background: var(--gold); }
    li a:hover { background: var(--brand-wash); color: var(--ink); } li a.active { color: var(--brand-700); font-weight: 500; background: var(--brand-wash); }
    /* The app's pale green glow behind the top of every page. */
    .main { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; background: var(--overview-mesh); }
    /* Kim's boards: the overview pages and the Dashboard sit on the boards' layered mesh; other pages keep the glow. */
    /* Kim (demo round): every page sits on the boards' page mesh; cards stay white. */
    .top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); padding: var(--s-2) var(--s-5); background: var(--white); border-bottom: 1px solid var(--line); }
    .grow { flex: 1 1 0; min-width: 0; }
    .field { display: flex; align-items: center; gap: var(--s-2); min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-md); border: 1px solid var(--brand); background: var(--brand-50); color: var(--brand-700); }
    .field select { padding: 0; border: 0; border-radius: 0; background: transparent; color: inherit; font-size: var(--fs-sm); font-weight: 500; min-height: var(--ctl); max-width: 210px; cursor: pointer; text-overflow: ellipsis; --chev: var(--brand-700); --chev-x: var(--s-0); }
    .menu { display: none; min-height: var(--ctl); padding: 0 var(--s-3); border-radius: var(--r-pill); border: 1px solid var(--brand); background: var(--brand-50); color: var(--brand-700); font-size: var(--fs-md); font-weight: 500; align-items: center; gap: var(--s-2); cursor: pointer; }
    @media (max-width: 1099px) {
      .me .who { display: none; }
    }
    /* Live test (25 Dec 2026): the menu folded only under 760 px, but the page needed 560 px beside its 264, so from 761 to
       about 840 px the whole menu stood above every page and its title began 1,364 px down. It folds under 1000 px now, so a
       page beside it never has less than about 700 px, and opens over the page (it used to push the page, and the Menu
       button with it, one screen down). It keeps the window's height from the rule above: left to its own it grew as tall
       as all its links, and the last ones could not be reached. The bell and the chats keep their counts in the top bar at
       every width. */
    @media (max-width: 1000px) {
      .side { display: none; position: fixed; inset: 0 auto 0 0; z-index: 70; width: min(20rem, calc(100% - var(--s-8))); max-width: none; border-right: 0; box-shadow: var(--shadow-lift); }
      .side.open { display: flex; }
      .sidelist { overscroll-behavior: contain; }
      .shutmenu { display: inline-flex; }
      .shade { position: fixed; inset: 0; z-index: 69; background: var(--brand-veil); }
      .menu { display: inline-flex; }
      .top { padding: var(--s-2) var(--s-3); }
      .field select { max-width: 180px; }
      .gsearch { flex-basis: 120px; }
      /* The suggestions end where the box ends and grow to the left: begun at its left end they ran off a phone's screen
         (25 Dec 2026). */
      .suggest { left: auto; width: 100%; }
    }
    /* Phones: the banner carries the page title, so the top bar keeps two rows: menu and account, then scope and search. */
    @media (max-width: 600px) {
      .grow { display: none; }
      .menu { margin-right: auto; }
      .top > .field { order: 8; }
      .gsearch { order: 9; flex: 1 1 7rem; min-width: 7rem; max-width: none; }
      .top > .field { min-width: 0; flex: 0 1 auto; }
      .field select { max-width: 160px; }
    }
    main { padding: var(--s-4) var(--s-5) var(--s-7); display: flex; flex-direction: column; gap: var(--s-3); } main:focus { outline: none; }
    /* Picker B: the group's tabs are one segmented bar (global .segbar), as wide as its links. */
    .grouptabs { align-self: flex-start; }
    .drills { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); margin: var(--s-4) 0 var(--s-2); padding: var(--s-2) var(--s-1); font-size: var(--fs-sm); }
    .drills .dt { font-weight: 500; color: var(--text); }
    .drills .dpill { font-size: var(--fs-xs); font-weight: 500; padding: var(--s-0) var(--s-2); border-radius: var(--r-pill); background: var(--gold-50); color: var(--gold-800); }
    .drills a { color: var(--brand-700); font-weight: 500; text-decoration: none; }
    .drills a:hover { text-decoration: underline; }
    .drills a.active { color: var(--ink); }
    .drills a + a::before { content: '·'; margin-right: var(--s-3); color: var(--muted); }
    /* No menu on paper. */
    @media print { .side, .side.open, .shade, .menu, .opening { display: none; } }
  `,
})
export class Shell {
  protected readonly access = inject(AccessService);
  /** Sakuna step 2: active and monitoring disasters, pinned under Disasters in the sidebar. */
  protected readonly pinnedDisasters = inject(PinnedDisasters);
  private readonly clock = inject(Clock);
  private readonly router = inject(Router);
  private readonly recordTab = inject(RecordTab);
  protected readonly bar = inject(GroupBar);
  private readonly toasts = inject(Toasts);
  private readonly shut = signal<Record<string, boolean>>({});
  /** The next page has been on its way for longer than a moment. */
  protected readonly opening = signal(false);
  private readonly asking = inject(ASKING_PORTAL);
  /** The folded side menu (a window of 1000 px and under) is open over the page. */
  protected readonly menuOpen = signal(false);
  private readonly menuButton = viewChild<ElementRef<HTMLElement>>('menuButton');
  private readonly menuShut = viewChild<ElementRef<HTMLElement>>('menuShut');
  private readonly sideList = viewChild<ElementRef<HTMLElement>>('sideList');
  /** The menu's list goes on above or below what shows (menu-scroll.ts). */
  protected readonly cut = signal({ above: false, below: false }, { equal: (a, b) => a.above === b.above && a.below === b.below });
  protected readonly menuLink = MENU_LINK;
  private readonly outlet = viewChild(RouterOutlet);
  private readonly outlets = inject(ChildrenOutletContexts);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => {
        this.menuOpen.set(false);
        return this.router.url;
      }),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );
  private readonly segments = computed(() => this.url().split('?')[0].split('/').filter(Boolean));
  /** A request page and a service page belong to the Dokyu or Tulong tab they came from. */
  private readonly place = computed(() => {
    const [a, b] = this.segments();
    if (a === 'requests' && (b === 'dokyu' || b === 'tulong')) return [b, b === 'dokyu' ? 'request-queue' : 'applications'];
    if (a === 'chats') return ['chats', b ?? 'inbox'];
    if (a === 'services' && b) {
      const [tab, cat, queue] = b.startsWith('tulong')
        ? ['tulong', 'programs', 'applications']
        : ['dokyu', 'services-catalogue', 'request-queue'];
      // Counter staff without the catalogue reach a walk-in form from the queue: it belongs there.
      return [tab, canOpenSub(this.access.current(), tab, cat) ? cat : queue];
    }
    // Inner pages belong to the sub function they were opened from.
    if (a === 'residents' && b === 'resident' && this.segments()[3] === 'review') return [a, 'verification-queue'];
    if (a === 'dokyu' && b === 'add-service') return [a, 'services-catalogue'];
    if (a === 'tulong' && b === 'add-program') return [a, 'programs'];
    const inner: Record<string, string> = {
      'residents/resident': 'resident-registry',
      'residents/verification': 'verification-queue',
      'residents/household': 'households',
      'digital-id/card': 'resident-ids',
      'digital-id/issue': 'resident-ids',
      'digital-id/wallet': 'government-id-wallet',
      'digital-id/scan': 'qr-scan-log',
    };
    if (inner[a + '/' + b]) return [a, inner[a + '/' + b]];
    return [a ?? 'dashboard', b ?? 'overview'];
  });
  protected readonly activeTab = computed(() => this.place()[0]);
  protected readonly activeSub = computed(() => this.place()[1]);

  protected readonly clusters = computed(() => {
    const me = this.access.current();
    return CLUSTERS.map((label) => ({
      label,
      open: !this.shut()[label],
      tabs: this.access
        .tabs()
        .filter((t) => t.cluster === label)
        .map((t) => {
          const subs = t.subs.filter(
            (s) =>
              canOpenSub(me, t.key, s.slug) &&
              !feesInServices(me, t.key, s.slug) &&
              !(this.mode === 'api' && hiddenInNav(me, t.key, s.slug)),
          );
          // Sakuna shows its groups (AUDIT-NAV §2), not its sub functions one by one; every other tab lists its subs as before.
          const sakuna = t.key === 'sakuna' ? sakunaEntries(me, this.mode, t.subs) : [];
          // FE-17: the staff Sakuna FAQ comes last, for anyone with a Sakuna page (canOpenSakunaFaq, its guard's rule).
          // Designer (9 Dec 2026): at most three open disasters are pinned, one line each; Disasters shows how many are open,
          // and "All N open disasters" opens the rest. However many disasters there are, the sidebar keeps its length.
          const open = this.pinnedDisasters.ordered().length;
          const pins: { key: string; label: string; path: string; pin?: string; more?: boolean }[] = this.pinnedDisasters
            .shown()
            .map((d) => ({ key: 'disaster:' + d.id, label: d.name, path: '/sakuna/disasters/' + d.id, pin: d.state }));
          if (open > pins.length)
            pins.push({ key: 'disasters-more', label: 'All ' + open + ' open disasters', path: '/sakuna/disasters', more: true });
          const withPins = sakuna.flatMap((e) => (e.key === 'disasters' ? [{ ...e, count: open || undefined }, ...pins] : [e]));
          const own: { key: string; label: string; path: string; pin?: string; count?: number; more?: boolean }[] =
            t.key === 'sakuna'
              ? withPins.length
                ? [...withPins, SAKUNA_FAQ_ENTRY]
                : []
              : // Owner, 23 Nov 2026: Residents shows four entries (core/resident-groups.ts), not its seven sub functions.
                t.key === 'residents'
                ? residentEntries(me, this.mode, t.subs)
                : subs.map((s) => ({ key: s.slug, label: s.label, path: '/' + t.key + '/' + s.slug }));
          // Q-55 (display only): API builds list "Overview" first in the five sections, and the header opens it.
          const links =
            this.mode === 'api' && isOverviewTab(t.key) && own.length && canOpenOverview(me, t.key)
              ? [{ key: 'overview', label: 'Overview', path: '/' + t.key + '/overview' }, ...own]
              : own;
          return {
            key: t.key,
            label: t.label,
            icon: t.icon,
            links: links.map((l) => ({ ...l, label: displayLabel(l.label) })),
            firstPath: links[0]?.path ?? '/' + t.key + '/' + t.subs[0].slug,
          };
        })
        .filter((t) => t.links.length),
    })).filter((c) => c.tabs.length);
  });

  private readonly mode: Mode = this.access.mode === 'local' ? 'local' : 'api';
  /** The sidebar entry to highlight: a Sakuna or Residents group (any of its member pages), or the sub function elsewhere. */
  protected readonly activeEntry = computed(() => {
    if (this.activeTab() === 'residents') return residentGroupOfUrl(this.url())?.key ?? this.activeSub();
    // One person page (owner, 18 Dec 2026): a person's sections, offices and contacts area are part of their page in
    // Admin users, so Admin users stays marked there.
    if (
      this.activeTab() === 'access' &&
      this.activeSub() === 'permissions' &&
      this.mode === 'api' &&
      hiddenInNav(this.access.current(), 'access', 'permissions')
    )
      return 'admin-users';
    if (this.activeTab() !== 'sakuna') return this.activeSub();
    const pinned = /^\/sakuna\/disasters\/([^/?#]+)/.exec(this.url())?.[1];
    if (pinned && this.pinnedDisasters.shown().some((d) => d.id === pinned)) return 'disaster:' + pinned;
    return groupOfUrl(this.url())?.key ?? this.activeSub();
  });
  /** FE-01: the open route is a board (`data.board`), which shows the group's tabs as its own chips. */
  protected readonly boardPage = computed(() => {
    this.url();
    let r = this.router.routerState.snapshot.root;
    while (r.firstChild) r = r.firstChild;
    return !!r.data['board'];
  });
  /** The tab row of the open Sakuna or Residents group: shown when the person has more than one tab there, or a test-stage tool. */
  protected readonly groupRow = computed(() => {
    const tab = this.activeTab();
    if (tab !== 'sakuna' && tab !== 'residents') return null;
    const g = tab === 'sakuna' ? groupOfUrl(this.url()) : residentGroupOfUrl(this.url());
    if (!g) return null;
    const me = this.access.current();
    const tabs = visibleTabs(g, me, this.mode),
      tools = visibleTools(g, me, this.mode);
    if (tabs.length + tools.length < 2) return null;
    // A record page may say which tab its record belongs to (a decided verification is not "To review").
    const hinted = this.recordTab.tabFor(this.url());
    const current = hinted === undefined ? tabOfUrl(g, this.url()) : (tabs.find((t) => t.path === hinted) ?? null);
    return { label: g.label, tabs, tools, current };
  });

  protected readonly lguWide = computed(() => !!tabByKey(this.activeTab())?.lguOnly);

  /** The barangays this person may filter to: their own scope, or all 27. */
  protected readonly barangays = computed(() => {
    const scope = this.access.current().scope;
    return scope === 'lgu' || this.access.current().superAdmin ? BARANGAYS.map((b) => b.name) : scope;
  });
  protected readonly scopeAll = computed(() => {
    const n = this.barangays().length;
    // Look check P2 (25 Dec 2026): "Whole LGU · 27 barangays" broke in two lines in the box on a tablet and a phone.
    return n === BARANGAYS.length ? 'All 27 barangays' : 'My ' + n + (n === 1 ? ' barangay' : ' barangays');
  });
  protected readonly myInitials = computed(() => initials(this.access.current().name));

  protected toggle(label: string) {
    this.shut.update((s) => ({ ...s, [label]: !s[label] }));
  }

  /** FE-12: the chat inbox is for people who can open a request queue, and in API builds those who read Command & response (incident report chats). */
  protected readonly canSeeChats = computed(() => canOpenChats(this.access.current(), this.access.mode === 'api'));
  private readonly injector = inject(Injector);
  /** API builds: the server's unread total, asked for on navigation (at most every 15 s) and every minute. */
  private readonly serverUnread = signal(0);
  /** The sample build's chat store, loaded with the chat code (not part of the first download). */
  private readonly sampleChats = signal<ChatSample | null>(null);
  /** Unread resident messages: the sample store's count in the sample build (read only), the server's otherwise. */
  protected readonly chatUnread = computed(() => {
    if (!this.canSeeChats()) return 0;
    if (this.access.mode === 'api') return this.serverUnread();
    return this.sampleChats()?.list('all').unread_total ?? 0;
  });
  private chatsAsked = 0;
  private gone = false;
  private readonly chatTimer =
    this.access.mode === 'api' && typeof window !== 'undefined' ? setInterval(() => void this.askUnread(true), 60_000) : null;

  constructor() {
    // Every form in the portal says when a box is at its limit.
    inject(BoxLimits);
    this.bar.connect(() => (this.boardPage() ? null : this.groupRow()));
    // Asked again as time passes and on coming back to the tab; the server is asked only when the list is a few minutes old.
    effect(() => {
      this.access.current();
      this.clock.now();
      untracked(() => {
        if (!document.hidden || !this.pinnedDisasters.known()) void this.pinnedDisasters.refresh();
      });
    });
    // A shell torn down before the chat code arrives (sign-out, a test) takes nothing from it.
    if (this.access.mode === 'local')
      void import('../core/chat-sample')
        .then((m) => {
          if (!this.gone) this.sampleChats.set(this.injector.get(m.ChatSample));
        })
        .catch(() => {});
    effect(() => {
      this.url();
      this.access.current();
      untracked(() => void this.askUnread(false));
    });
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      if (this.chatTimer) clearInterval(this.chatTimer);
    });
    // QA (10 Dec 2026): a new page opens at its top, not at the last page's scroll position (a short page opened
    // halfway down showed only background). A page the person goes back to, by the browser's Back or a back link, opens
    // where they left it (return-place.ts), and a change of filter in the address (the query) keeps the place on the page.
    const history = inject(NavHistory);
    let trigger: 'imperative' | 'popstate' | 'hashchange' = 'imperative',
      returning = false;
    let path = pathOf(this.router.url);
    /** How far down each page was when it was left. */
    const places = new Map<string, number>();
    /** Which page each of its lists was on. */
    const lists = inject(ListPlaces);
    let stop = () => {};
    inject(DestroyRef).onDestroy(() => {
      stop();
      lists.forget();
    });
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationStart) {
        trigger = e.navigationTrigger ?? 'imperative';
        returning = history.returning();
        const leaves = pathOf(e.url) !== path,
          byBrowser = trigger === 'popstate';
        // A list that writes its own address as it opens stays the page the person goes back to.
        if (leaves || byBrowser) stop();
        // The browser has moved the page already when its Back button reaches the router: that is no place to keep.
        if (leaves && !byBrowser) places.set(path, window.scrollY);
        if (leaves) lists.leave(path);
      }
      if (e instanceof NavigationSkipped && e.code === NavigationSkippedCode.IgnoredSameUrlNavigation && fromMenu(this.router))
        return void this.openAgain();
      if (!(e instanceof NavigationEnd)) return;
      // Gone on to another page while the portal was asked about the last one.
      this.asking.set(false);
      const next = pathOf(e.urlAfterRedirects);
      if (next === path && fromMenu(this.router)) void this.openAgain();
      if (next !== path) lists.arrive(next, returning);
      if (next !== path && canScroll()) {
        const place = places.get(next),
          main = document.getElementById('main');
        places.delete(next);
        if (returning && place && main) stop = returnTo(place, main);
        else if (trigger !== 'popstate') window.scrollTo({ top: 0, left: 0 });
      }
      path = next;
    });
    // On a slow line a pressed link gave no sign until its page had arrived, for many seconds (25 Dec 2026). Read through a
    // computed: the router's own signal changes at each step of one opening, and the half second would start again.
    const moving = computed(() => !!this.router.currentNavigation() || this.asking());
    effect((onCleanup) => {
      if (!moving()) return;
      const soon = setTimeout(() => this.opening.set(moving()), OPENING_AFTER_MS);
      onCleanup(() => {
        clearTimeout(soon);
        this.opening.set(false);
      });
    });
    // The menu shows the open page's own link when the portal loads, when the page changes and when the pinned disasters
    // arrive above it. A change of filter in the address is the same page and leaves the menu alone.
    const page = computed(() => pathOf(this.url() ?? '') + ' ' + this.activeEntry());
    const pins = computed(() =>
      this.pinnedDisasters
        .shown()
        .map((d) => d.id)
        .join(),
    );
    effect(() => {
      page();
      pins();
      untracked(() => afterNextRender(() => this.showOwnLink(), { injector: this.injector }));
    });
    afterNextRender(() => this.watchMenu());
    // Owner (17 Dec 2026): the Super Admin is never stuck in a relief flow. On a relief page the portal makes sure
    // they hold every relief office, warehouse and review assignment (core/super-admin-relief.ts), then opens the
    // page again so it reads with them.
    effect(() => {
      const url = this.url() ?? this.router.url;
      const me = this.access.signedIn();
      if (this.access.mode !== 'api' || !me?.superAdmin || !url.startsWith('/sakuna/relief-and-logistics')) return;
      untracked(() => void this.openReliefToSuperAdmin(url));
    });
    // A saved barangay filter the person can no longer see goes back to the whole scope.
    effect(() => {
      const f = this.access.scopeFilter();
      if (f === 'ALL' || !this.access.current().id) return;
      if (!this.barangays().includes(f)) untracked(() => this.access.scopeFilter.set('ALL'));
    });
  }

  /** The menu's scrolling is read here, not in the template: a scroll redraws nothing unless a sign comes or goes. */
  private watchMenu() {
    const list = this.sideList()?.nativeElement;
    if (!list || this.gone) return;
    const read = () => this.cut.set(cutOff(list));
    list.addEventListener('scroll', read, { passive: true });
    if (typeof ResizeObserver === 'undefined') return;
    // The window got shorter, a section opened or the pinned disasters arrived.
    const seen = new ResizeObserver(read);
    seen.observe(list);
    if (list.firstElementChild) seen.observe(list.firstElementChild);
    this.injector.get(DestroyRef).onDestroy(() => seen.disconnect());
  }
  /** Brings the open page's own link into view in the menu; a link already in view moves nothing. */
  private showOwnLink() {
    const list = this.sideList()?.nativeElement;
    // Folded away, the menu has no height: it is asked again when it opens.
    if (!list?.clientHeight) return;
    const own =
      list.querySelector<HTMLElement>('ul a[aria-current="page"]') ?? list.querySelector<HTMLElement>('a.tab[aria-current="page"]');
    if (own) bringInto(list, own);
    this.cut.set(cutOff(list));
  }
  /** "More below" under the menu's list: most of a list further down. */
  protected menuDown() {
    const list = this.sideList()?.nativeElement;
    if (list) list.scrollTop += list.clientHeight * 0.8;
  }

  /** The Menu button: the menu opens over the page and the keyboard goes into it. */
  protected openMenu() {
    this.menuOpen.set(true);
    afterNextRender(
      () => {
        this.menuShut()?.nativeElement.focus();
        this.showOwnLink();
      },
      { injector: this.injector },
    );
  }
  /** Close, Escape, a press beside the menu or a chosen page: the keyboard is back on the Menu button. */
  protected closeMenu() {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.menuButton()?.nativeElement.focus({ preventScroll: true });
  }
  /**
   * A page chosen in the open menu closes it at once; one opened in another tab leaves it as it is. Beside the page, a link
   * pressed with the mouse gives the keys to the page: Page Down, Space and the arrows moved the menu's own list instead
   * (25 Dec 2026). Pressed with Enter (no clicks counted), the link keeps the focus for the next one.
   */
  protected picked(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || !(event.target as Element).closest('a')) return;
    if (this.menuOpen()) this.closeMenu();
    else if (event.detail > 0) this.focusPage();
  }
  /** "Skip to content": the link alone would load the portal's first page, because every address starts at the root. */
  protected skipToPage(event: Event) {
    event.preventDefault();
    this.focusPage();
  }
  /** The keyboard goes to the page; the page itself doesn't move. */
  private focusPage() {
    document.getElementById('main')?.focus({ preventScroll: true });
  }
  /** Tab went past the menu's last link into the page: the menu does not stay over what has the focus. */
  protected pageFocused() {
    if (this.menuOpen()) this.menuOpen.set(false);
  }

  /** The open page opens afresh, with no filter and no search, as when its own menu link is pressed (core/menu-link.ts). */
  private async openAgain() {
    this.menuOpen.set(false);
    const outlet = this.outlet();
    if (!outlet || !(await openAfresh(outlet, this.outlets, this.router)) || this.gone) return;
    // A tab inside the page went away with it. A menu link pressed with Enter keeps the focus.
    if (document.activeElement === document.body) this.focusPage();
    if (canScroll()) window.scrollTo({ top: 0, left: 0 });
  }

  private async openReliefToSuperAdmin(url: string) {
    const { SuperAdminRelief } = await import('../core/super-admin-relief');
    if (this.gone) return;
    if (!(await this.injector.get(SuperAdminRelief).ensure()) || this.gone) return;
    this.toasts.success('As Super Admin you can work in every relief office, warehouse and program.');
    // What is being typed there stays, and is not asked about: the next relief page reads with the new access.
    if (this.router.url !== url || this.typedOnPage()) return;
    // In its place: passing by the first page and back put that page on the trail, so the Back link named it (25 Dec 2026).
    await this.openAgain();
  }

  /** Something typed on the open page isn't saved yet: its one question knows (core/typed-work.ts), or the page's own. */
  private typedOnPage(): boolean {
    const outlet = this.outlet(),
      page = outlet?.isActivated ? (outlet.component as { typed?: { dirty?(): boolean }; unsaved?(): unknown }) : null;
    return !!page?.typed?.dirty?.() || page?.unsaved?.() === true;
  }

  private async askUnread(force: boolean) {
    if (this.access.mode !== 'api' || !this.access.signedIn() || !this.canSeeChats()) return;
    if (!force && Date.now() - this.chatsAsked < 15_000) return;
    this.chatsAsked = Date.now();
    try {
      const { RequestChats } = await import('../core/chat-api');
      if (this.gone) return;
      const r = await this.injector.get(RequestChats).list('unread');
      if (this.gone) return;
      this.serverUnread.set(r.unread_total ?? 0);
    } catch {
      // No count is shown rather than a wrong one.
    }
  }

  protected readonly searchSvc = inject(SearchService);
  protected readonly typed = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(-1);
  protected readonly suggestions = computed(() => (this.typed().trim().length >= 2 ? this.searchSvc.suggest(this.typed()) : []));

  /**
   * Ctrl+K or Cmd+K jumps to the search box; Escape closes the open menu, and only it: a box or a filter panel open in the
   * page under it stays (the key is marked as used, as `appDialog` does). A box that opens over the menu folds the menu.
   */
  protected shortcut(event: KeyboardEvent) {
    if (event.key === 'Escape' && this.menuOpen()) {
      event.preventDefault();
      this.closeMenu();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      document.getElementById('gsearch')?.focus();
    }
  }

  protected search(event: Event, q: string) {
    event.preventDefault();
    this.open.set(false);
    if (!q.trim()) return;
    this.searchSvc.remember(q);
    void this.router.navigate(['/search'], { queryParams: { q: q.trim() } });
  }

  /** Arrow keys move through the suggestions, Enter opens one, Escape closes the list. */
  protected key(event: KeyboardEvent, box: HTMLInputElement) {
    const count = this.typed() ? this.suggestions().length + 1 : this.searchSvc.recent().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.open.set(true);
      if (count)
        this.active.update((a) => (a + (event.key === 'ArrowDown' ? 1 : -1) + count + (a < 0 && event.key === 'ArrowUp' ? 1 : 0)) % count);
    } else if (event.key === 'Escape') {
      this.open.set(false);
      this.active.set(-1);
    } else if (event.key === 'Enter' && this.active() >= 0) {
      event.preventDefault();
      if (!this.typed()) this.pickRecent(this.searchSvc.recent()[this.active()], box);
      else if (this.active() < this.suggestions().length) this.pickHit(this.suggestions()[this.active()], box);
      else this.search(event, box.value);
    }
  }

  protected pickHit(h: Hit, box: HTMLInputElement) {
    this.searchSvc.remember(this.typed());
    this.open.set(false);
    this.typed.set('');
    box.value = '';
    if (h.scope) {
      this.access.scopeFilter.set(h.scope);
      void this.router.navigateByUrl('/');
    } else {
      void this.router.navigate(h.link, { queryParams: h.params });
    }
  }

  protected pickRecent(q: string, box: HTMLInputElement) {
    box.value = q;
    this.typed.set(q);
    this.open.set(false);
    void this.router.navigate(['/search'], { queryParams: { q } });
  }

  /** Lets a click on a suggestion land before the list closes. */
  protected closeSoon() {
    setTimeout(() => this.open.set(false), 120);
  }

  protected signOut() {
    // The sign-in route signs the person out (`guestGuard`), after the page has asked about work not saved.
    void this.router.navigateByUrl('/sign-in', { info: { signOut: true } });
  }

  /** A problem from the server while switching view (API mode), shown in the bar under the top bar. */
  protected readonly viewError = signal('');

  protected async viewAs(id: string, picker?: HTMLSelectElement) {
    this.viewError.set('');
    try {
      await this.access.viewAs(id);
    } catch (e) {
      this.viewError.set("Couldn't switch the view. " + describeError(e));
      // The switch did not happen: the picker goes back to the person still in view.
      if (picker) picker.value = this.access.current().id;
      return;
    }
    // Flow 4 (17 Dec 2026): back to your own view, you are back where you started viewing (Admin users, say).
    const back = id === this.access.signedIn()?.id ? this.access.takeViewAsReturn() : '';
    void this.router.navigateByUrl(back || '/');
  }
}

/** The address without its query or fragment: a different value is a different page. */
function pathOf(url: string): string {
  return url.split(/[?#]/)[0];
}

/** A real browser (jsdom, in the unit tests, has no scrolling). */
function canScroll(): boolean {
  return typeof window !== 'undefined' && !/jsdom/i.test(navigator.userAgent);
}
