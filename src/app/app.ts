import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationEnd, NavigationError, Router, RouterOutlet } from '@angular/router';
import { rowClickButton, rowDoubleClickButton, rowDoubleClickTarget } from './pages/row-open';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  host: { '(document:dblclick)': 'openRow($event)', '(document:click)': 'pickRow($event)' },
  // QA (10 Dec 2026): while the first page waits for the session check, say so instead of showing an empty screen.
  template: `@if (!started()) {
      <p class="boot" role="status"><span class="bootdot" aria-hidden="true"></span>Loading Milagros Admin…</p>
    }
    <router-outlet />`,
})
export class App {
  protected readonly started = signal(false);
  private readonly router = inject(Router);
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
      if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) this.started.set(true);
    });
  }
}
