import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationEnd, NavigationError, Router, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  // QA (10 Dec 2026): while the first page waits for the session check, say so instead of showing an empty screen.
  template: `@if (!started()) {
      <p class="boot" role="status"><span class="bootdot" aria-hidden="true"></span>Loading Milagros Admin…</p>
    }
    <router-outlet />`,
})
export class App {
  protected readonly started = signal(false);
  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((e) => {
        if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) this.started.set(true);
      });
  }
}
