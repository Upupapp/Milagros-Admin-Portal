import { Location } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { AccessService } from './core/access';
import { FIRST_PAGE_FAILED, PAGE_NOT_LOADED } from './core/stale-build';
import { rowClickButton, rowDoubleClickButton, rowDoubleClickTarget } from './pages/row-open';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  host: { '(document:dblclick)': 'openRow($event)', '(document:click)': 'pickRow($event)' },
  // QA (10 Dec 2026): while the first page waits for the session check, say so instead of showing an empty screen. The screen
  // is never empty until a page is open (25 Dec 2026): a guard that sends the person on is still on the way, and a page or a
  // check that doesn't come says so. Sign out is there for a shared computer.
  template: `@if (!started()) {
      @if (failed(); as again) {
        <div class="boot failed">
          <p role="alert">{{ notLoaded }}</p>
          <button type="button" class="btn primary" (click)="again()">Try again</button>
          @if (access.unanswered() || access.signedIn()) { <button type="button" class="btn" (click)="signOut()">Sign out</button> }
        </div>
      } @else {
        <p class="boot" role="status"><span class="bootdot" aria-hidden="true"></span>Loading Milagros Admin…</p>
      }
    }
    <router-outlet />`,
})
export class App {
  protected readonly access = inject(AccessService);
  protected readonly started = signal(false);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly firstPage = inject(FIRST_PAGE_FAILED);
  protected readonly notLoaded = PAGE_NOT_LOADED;
  /** The saved sign-in could not be checked, or the first page didn't come: what Try again does. */
  protected readonly failed = computed(() => this.access.unanswered() ?? this.firstPage());
  /** The next person on this computer starts at the sign-in page, not at the address the last one had open. */
  protected signOut() {
    this.firstPage.set(null);
    this.location.replaceState('/sign-in');
    void this.router.navigateByUrl('/sign-in', { info: { signOut: true } }).catch(() => {});
  }
  /** A double click on any table row opens the record the row links to (see rowDoubleClickTarget). */
  protected openRow(e: MouseEvent) {
    const to = rowDoubleClickTarget(e.target);
    if (to) {
      window.getSelection?.()?.removeAllRanges();
      void this.router.navigateByUrl(to).catch(() => {});
      return;
    }
    rowDoubleClickButton(e.target)?.click();
  }
  /** A click anywhere on a row whose name opens its record beside the list (see rowClickButton). */
  protected pickRow(e: MouseEvent) {
    if (e.button !== 0 || e.defaultPrevented) return;
    rowClickButton(e.target)?.click();
  }
  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationEnd) this.started.set(true);
    });
  }
}
