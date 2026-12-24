import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { manilaDay } from './dates';

/**
 * The portal's one clock (edge checks J1 and R2, 25 Dec 2026): `now` and the Manila day, kept up to date while a page
 * stays open. A page left open past midnight offered yesterday as "today", and a SitRep that fell due on a wall screen
 * was not shown as overdue until someone reloaded. Read `today()` and `now()` in templates and computeds instead of
 * working the day out once when the page opens. Pages that count seconds down keep their own timer.
 */
@Injectable({ providedIn: 'root' })
export class Clock {
  static readonly TICK_MS = 30_000;
  private readonly at = signal(Date.now());
  /** The time now in epoch milliseconds, at most half a minute behind. */
  readonly now = this.at.asReadonly();
  /** Today in Milagros, "2026-12-25". */
  readonly today = computed(() => manilaDay(this.at()));

  constructor() {
    if (typeof window === 'undefined') return;
    // Timers sleep with the PC and slow down in a hidden tab, so the clock is also read when the person comes back.
    const tick = () => void this.tick();
    const timer = setInterval(tick, Clock.TICK_MS);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    });
  }

  /** Reads the time now, and gives today. Call it when a form opens or is saved, so neither is half a minute behind. */
  tick(): string {
    this.at.set(Date.now());
    return this.today();
  }
}
